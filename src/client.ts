import { UserError } from "./errors.js";
import { serviceOf, Throttle } from "./throttle.js";

const BASE = "https://ops.epo.org/3.2/";
const MAX_BYTES = 30 * 1024 * 1024;

export interface Credentials {
  key: string;
  secret: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class OpsClient {
  private token?: { value: string; expiresAt: number };
  private pendingToken?: Promise<string>;
  private quota: { hourlyBytesUsed?: number; weeklyBytesUsed?: number } = {};

  constructor(
    private readonly credentials: Credentials,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly throttle = new Throttle(),
  ) {}

  async xml(path: string, params: Record<string, string> = {}): Promise<string> {
    return new TextDecoder().decode(await this.get(path, params, "application/xml"));
  }

  pdf(path: string, page: number): Promise<Uint8Array> {
    return this.get(path, { Range: String(page) }, "application/pdf");
  }

  usage() {
    return { ...this.quota, ...this.throttle.status() };
  }

  private async get(path: string, params: Record<string, string>, accept: string): Promise<Uint8Array> {
    const query = new URLSearchParams(params).toString();
    const url = `${BASE}rest-services/${path}${query && `?${query}`}`;

    for (let retried = false; ; retried = true) {
      const token = await this.accessToken();
      const wait = this.throttle.reserve(serviceOf(path));
      if (wait > 0) await sleep(wait);
      const res = await this.request(url, { headers: { Authorization: `Bearer ${token}`, Accept: accept } });
      this.remember(res.headers);
      if (res.ok) return this.body(res);
      const errorBody = new TextDecoder().decode(await this.body(res));
      if (res.status === 401 && !retried) {
        this.token = undefined;
        continue;
      }
      throw this.toError(res, errorBody);
    }
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(url, { ...init, redirect: "error", signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new UserError("EPO에 연결하지 못했습니다. 잠시 후 다시 시도하세요.");
    }
  }

  private async body(res: Response): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for await (const chunk of res.body ?? []) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new UserError("EPO 응답이 너무 큽니다.");
        chunks.push(chunk);
      }
    } catch (error) {
      if (error instanceof UserError) throw error;
      throw new UserError("EPO 응답을 받는 중 연결이 끊겼습니다.");
    }
    return Buffer.concat(chunks);
  }

  /** 동시에 여러 도구가 불려도 토큰은 한 번만 받는다. */
  private accessToken(): Promise<string> {
    if (this.token && Date.now() < this.token.expiresAt) return Promise.resolve(this.token.value);
    this.pendingToken ??= this.issueToken().finally(() => (this.pendingToken = undefined));
    return this.pendingToken;
  }

  private async issueToken(): Promise<string> {
    const basic = Buffer.from(`${this.credentials.key}:${this.credentials.secret}`).toString("base64");
    const res = await this.request(`${BASE}auth/accesstoken`, {
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=client_credentials",
    });
    const raw = new TextDecoder().decode(await this.body(res));
    if (!res.ok) throw new UserError(`EPO 인증에 실패했습니다 (HTTP ${res.status}). EPO_CONSUMER_KEY와 EPO_CONSUMER_SECRET을 확인하세요.`);
    try {
      const data = JSON.parse(raw) as { access_token?: string; expires_in?: string | number };
      if (!data.access_token) throw new Error("no token");
      const seconds = Number(data.expires_in) || 1200;
      this.token = { value: data.access_token, expiresAt: Date.now() + Math.max(0, seconds - 60) * 1000 };
      return data.access_token;
    } catch {
      throw new UserError("EPO 인증 응답을 읽지 못했습니다.");
    }
  }

  private remember(headers: Headers): void {
    // CDN 캐시에서 나온 응답의 한도와 사용량은 지금 내 상태가 아니다.
    if (headers.get("cf-cache-status") === "HIT") return;
    this.throttle.update(headers);
    const hourly = headers.get("x-individualquotaperhour-used");
    const weekly = headers.get("x-registeredquotaperweek-used");
    if (hourly) this.quota.hourlyBytesUsed = Number(hourly);
    if (weekly) this.quota.weeklyBytesUsed = Number(weekly);
  }

  private toError(res: Response, body: string): UserError {
    const reason = res.headers.get("x-rejection-reason");
    if (reason) return new UserError(`EPO 사용량 한도를 넘어 거절됐습니다 (${reason}). 시간당 한도는 1시간 안에, 주간 한도는 월요일 0시(GMT)에 풀립니다.`);
    if (res.status === 404) return new UserError("EPO에 해당 자료가 없습니다. 번호와 문헌 종류(A1, B1 등)를 확인하세요. 그 국가의 전문이 제공되지 않거나 검색 결과가 0건일 때도 이렇게 나옵니다.");
    const message = /<(?:\w+:)?message>([^<]{1,300})</.exec(body)?.[1]?.trim();
    return new UserError(`EPO 호출에 실패했습니다 (HTTP ${res.status})${message ? `: ${message}` : "."}`);
  }
}

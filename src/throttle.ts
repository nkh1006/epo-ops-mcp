import { UserError } from "./errors.js";

export type Service = "search" | "retrieval" | "inpadoc" | "images" | "other";

const WINDOW_MS = 60_000;
/** 도구가 멈춘 것처럼 보이지 않도록, 이보다 오래 기다려야 하면 바로 알려 준다. */
const MAX_WAIT_MS = 10_000;

/** 공식 문서의 서비스 구분(Table 16). */
export function serviceOf(path: string): Service {
  if (path.startsWith("published-data/search")) return "search";
  if (path.startsWith("published-data/images/")) return "images";
  if (path.startsWith("published-data/")) return "retrieval";
  if (path.startsWith("family/") || path.startsWith("legal/")) return "inpadoc";
  return "other";
}

/** 공식 문서의 예시(60000)는 밀리초다. HTTP 표준대로 초로 올 때도 받아들인다. */
export function parseRetryAfter(value: string | null): number {
  const n = Number(value);
  if (!value || !Number.isFinite(n) || n < 0) return WINDOW_MS;
  return n > 600 ? n : n * 1000;
}

/**
 * EPO 는 응답마다 서비스별 1분 허용 횟수를 알려 주고, 붐비면 줄인다.
 * 서버가 여러 대라 응답마다 값이 다를 수 있어, 공식 문서의 권고대로 최근 1분 중 가장 낮은 값에 맞춘다.
 */
export class Throttle {
  private limits: Record<Service, number> = { search: 5, retrieval: 50, inpadoc: 30, images: 50, other: 1000 };
  private calls: Record<Service, number[]> = { search: [], retrieval: [], inpadoc: [], images: [], other: [] };
  private loweredAt: Partial<Record<Service, number>> = {};
  private blockedUntil: Partial<Record<Service, number>> = {};
  private state = "unknown";

  constructor(private readonly now: () => number = Date.now) {}

  /** 호출 전에 기다릴 시간(ms)을 돌려준다. 동시에 불려도 겹치지 않도록 자리를 먼저 잡는다. */
  reserve(service: Service): number {
    const now = this.now();
    const calls = this.calls[service].filter((t) => t > now - WINDOW_MS);
    this.calls[service] = calls;
    const limit = Math.max(1, Math.floor(this.limits[service] * 0.9));
    const freeAt = calls.length >= limit ? calls[calls.length - limit]! + WINDOW_MS : now;
    const slot = Math.max(now, freeAt, this.blockedUntil[service] ?? 0);
    if (slot - now > MAX_WAIT_MS) {
      throw new UserError(`EPO의 1분 호출 한도에 도달했습니다(${service}). ${Math.ceil((slot - now) / 1000)}초 뒤에 다시 시도하세요.`);
    }
    calls.push(slot);
    return slot - now;
  }

  update(headers: Headers): void {
    const header = headers.get("x-throttling-control");
    if (!header) return;
    const now = this.now();
    this.state = /^\s*(\w+)/.exec(header)?.[1] ?? this.state;
    for (const [, name = "", color, count] of header.matchAll(/(\w+)=(\w+):(\d+)/g)) {
      if (!Object.hasOwn(this.limits, name)) continue;
      const service = name as Service;
      if (color === "black") {
        this.blockedUntil[service] = now + parseRetryAfter(headers.get("retry-after"));
        continue;
      }
      const limit = Number(count);
      const canRaise = now - (this.loweredAt[service] ?? -Infinity) >= WINDOW_MS;
      if (limit <= this.limits[service]) this.loweredAt[service] = now;
      if (limit <= this.limits[service] || canRaise) this.limits[service] = limit;
    }
  }

  status(): { state: string; requestsPerMinute: Record<Service, number> } {
    return { state: this.state, requestsPerMinute: { ...this.limits } };
  }
}

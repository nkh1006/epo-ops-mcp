import { UserError } from "./errors.js";

export interface PatentNumber {
  country: string;
  number: string;
  kind?: string;
}

/** EP1000000A1, EP.1000000.A1, US 2020/0123456 A1, KR 10-2023-0012345 처럼 적은 공보번호를 EPO 형식으로 맞춘다. */
export function parseNumber(input: string): PatentNumber {
  const compact = input.trim().toUpperCase().replace(/[\s.,/-]/g, "");
  const match = /^([A-Z]{2})([A-Z]{0,2}\d{1,13})([A-Z]\d?)?$/.exec(compact);
  if (!match) throw new UserError("공보번호를 알아볼 수 없습니다. 입력 예: EP1000000, EP1000000A1, US 11123456 B2, KR 10-2023-0012345 A");
  const [, country = "", raw = "", kind] = match;
  let number = raw;
  if (country === "EP") number = raw.padStart(7, "0");
  // 미국 공개번호는 연도 뒤 일련번호를 6자리로 쓴다: US 2020/0123456 -> US2020123456
  if (country === "US" && /^20\d{2}0\d{6}$/.test(raw)) number = raw.slice(0, 4) + raw.slice(5);
  // 한국 공개번호는 맨 앞의 권리 구분(10)을 뺀다: KR 10-2023-0012345 -> KR20230012345
  if (country === "KR" && /^10(19|20)\d{9}$/.test(raw)) number = raw.slice(2);
  return { country, number, kind };
}

/** 문헌 종류(A1, B1)가 있으면 docdb, 없으면 epodoc 형식의 경로를 만든다. */
export function publicationPath({ country, number, kind }: PatentNumber): string {
  return kind ? `publication/docdb/${country}.${number}.${kind}` : `publication/epodoc/${country}${number}`;
}

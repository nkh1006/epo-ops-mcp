import { find, first, list, type Node, text } from "./xml.js";

export const date = (value: string): string => value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");

/** 같은 문헌이 docdb·epodoc·original 형식으로 겹쳐 오므로 docdb 하나만 골라 EP1000000A1 로 적는다. */
function documentId(ref: Node | undefined): { number: string; date: string } | undefined {
  const ids = find(ref, "document-id");
  const id = ids.find((n) => n["@document-id-type"] === "docdb") ?? ids[0];
  if (!id) return undefined;
  return { number: first(id, "country") + first(id, "doc-number") + first(id, "kind"), date: date(first(id, "date")) };
}

const label = (ref: Node | undefined): string | undefined => {
  const id = documentId(ref);
  return id && (id.date ? `${id.number} (${id.date})` : id.number);
};

const unique = (values: string[]): string[] => [...new Set(values.filter(Boolean))];

function names(biblio: Node | undefined, group: string, item: string): string[] {
  const all = find(biblio, "parties", group, item);
  const latin = all.filter((n) => n["@data-format"] === "epodoc");
  return unique((latin.length > 0 ? latin : all).map((n) => first(n, `${item}-name`, "name")));
}

/** 영어를 먼저 고르고, 없으면 첫 번째 언어를 쓴다. */
function preferEnglish(nodes: Node[]): Node | undefined {
  return nodes.find((n) => String(n["@lang"]).toLowerCase() === "en") ?? nodes[0];
}

function classifications(biblio: Node | undefined): { cpc: string[]; ipc: string[] } {
  const cpc = find(biblio, "patent-classifications", "patent-classification")
    .filter((c) => /^CPC/i.test(String(find(c, "classification-scheme")[0]?.["@scheme"] ?? "")))
    .map((c) => `${first(c, "section")}${first(c, "class")}${first(c, "subclass")}${first(c, "main-group")}/${first(c, "subgroup")}`);
  const ipc = find(biblio, "classifications-ipcr", "classification-ipcr", "text").map((c) => {
    const m = /^([A-H]\d{2}[A-Z])\s*(\d+)\s*\/\s*(\d+)/.exec(text(c));
    return m ? `${m[1]}${m[2]}/${m[3]}` : text(c);
  });
  return { cpc: unique(cpc), ipc: unique(ipc) };
}

export function formatDocument(doc: Node, abstractLimit = Infinity): Node {
  const biblio = find(doc, "bibliographic-data")[0];
  const abstract = find(preferEnglish(find(doc, "abstract")), "p").map(text).join("\n");
  return {
    publication: label(find(biblio, "publication-reference")[0]) ?? `${doc["@country"]}${doc["@doc-number"]}${doc["@kind"]}`,
    ...(doc["@status"] ? { status: doc["@status"] } : {}),
    familyId: doc["@family-id"],
    title: text(preferEnglish(find(biblio, "invention-title"))),
    applicants: names(biblio, "applicants", "applicant"),
    inventors: names(biblio, "inventors", "inventor"),
    application: label(find(biblio, "application-reference")[0]),
    priorities: unique(find(biblio, "priority-claims", "priority-claim").map((p) => label(p) ?? "")),
    ...classifications(biblio),
    abstract: abstract.length > abstractLimit ? `${abstract.slice(0, abstractLimit)}…` : abstract,
  };
}

export function formatSearch(root: Node): Node {
  const search = find(root, "biblio-search")[0] ?? {};
  const total = Number(search["@total-result-count"] ?? 0);
  return {
    total,
    ...(total >= 10_000 && { note: "EPO는 전체 건수를 10,000까지만 셉니다. 실제로는 더 많을 수 있습니다." }),
    ...(total > 2_000 && { limit: "검색 결과는 앞의 2,000건까지만 볼 수 있습니다. 더 필요하면 조건을 좁히세요." }),
    results: find(search, "search-result", "exchange-documents", "exchange-document").map((d) => formatDocument(d, 300)),
  };
}

export const formatBiblio = (root: Node): Node => ({
  documents: find(root, "exchange-documents", "exchange-document").map((d) => formatDocument(d)),
});

function fulltext(root: Node, part: string): { language: unknown; languages: unknown[]; node?: Node } {
  const nodes = find(root, "fulltext-documents", "fulltext-document", part);
  const node = preferEnglish(nodes);
  return { language: node?.["@lang"], languages: nodes.map((n) => n["@lang"]), node };
}

export function formatClaims(root: Node): Node {
  const { node, ...languages } = fulltext(root, "claims");
  return { ...languages, claims: find(node, "claim", "claim-text").map(text).filter(Boolean) };
}

/** 상세설명은 길어서 문단 단위로 나눠 준다. */
export function formatDescription(root: Node, start: number, maxChars: number): Node {
  const { node, ...languages } = fulltext(root, "description");
  const paragraphs = find(node, "p").map(text).filter(Boolean);
  const picked: string[] = [];
  let size = 0;
  for (const p of paragraphs.slice(start - 1)) {
    if (picked.length > 0 && size + p.length > maxChars) break;
    picked.push(p.length > maxChars ? `${p.slice(0, maxChars)}… [문단이 길어 잘렸습니다]` : p);
    size += p.length;
  }
  const next = start + picked.length;
  return { ...languages, totalParagraphs: paragraphs.length, start, ...(next <= paragraphs.length && { nextStart: next }), text: picked.join("\n") };
}

export function formatFamily(root: Node): Node {
  const members = find(root, "patent-family", "family-member");
  return {
    total: members.length,
    familyIds: unique(members.map((m) => String(m["@family-id"] ?? ""))),
    members: members.map((m) => ({
      publication: label(find(m, "publication-reference")[0]),
      application: label(find(m, "application-reference")[0]),
      priorities: unique(find(m, "priority-claim").map((p) => label(p) ?? "")).join(", "),
    })),
  };
}

export function formatLegal(root: Node): Node {
  const events = find(root, "patent-family", "family-member").flatMap((member) =>
    find(member, "legal").map((e) => ({
      date: date(first(e, "L007EP")),
      publication: documentId(find(member, "publication-reference")[0])?.number,
      code: String(e["@code"] ?? "").trim(),
      event: String(e["@desc"] ?? "").trim(),
      details: find(e, "L500EP")
        .flatMap((d) => Object.values(d).flatMap(list))
        .filter((d) => d["@desc"])
        .map((d) => `${d["@desc"]}: ${text(d)}`),
    })),
  );
  return { total: events.length, events: events.sort((a, b) => b.date.localeCompare(a.date)) };
}

/** 구조가 복잡한 등록원부는 속성과 겹을 걷어 내고 값만 남긴다. */
export function simplify(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(simplify);
  if (typeof value !== "object" || value === null) return text(value);
  const node = value as Node;
  const entries = Object.entries(node).filter(([key]) => !key.startsWith("@") && key !== "#text");
  if (entries.length === 0) return text(node);
  return Object.fromEntries(entries.map(([key, child]) => [key, simplify(child)]));
}

export type RegisterSection = "biblio" | "events" | "procedural-steps" | "upp";

export function formatRegister(root: Node, section: RegisterSection): Node {
  const doc = find(root, "register-search", "register-documents", "register-document")[0];
  if (section === "events") {
    return {
      events: find(doc, "events-data", "dossier-event").map((e) => ({
        date: date(first(e, "event-date", "date")),
        code: first(e, "event-code"),
        event: first(e, "event-text"),
      })),
    };
  }
  if (section === "procedural-steps") {
    return {
      steps: find(doc, "procedural-data", "procedural-step").map((s) => ({
        phase: s["@procedure-step-phase"],
        code: first(s, "procedural-step-code"),
        texts: find(s, "procedural-step-text").map(text),
        dates: find(s, "procedural-step-date").map((d) => `${d["@step-date-type"] ?? "DATE"}: ${date(first(d, "date"))}`),
      })),
    };
  }
  return { status: doc?.["@status"], register: simplify(doc) };
}

export function formatConversion(root: Node): Node {
  const output = find(root, "standardization", "output")[0] ?? {};
  return {
    status: find(root, "meta").filter((m) => m["@name"] === "status").map((m) => m["@value"]).join(" "),
    results: Object.values(output).flatMap(list).flatMap((ref) => find(ref, "document-id")).map((id) => ({
      format: id["@document-id-type"],
      country: first(id, "country"),
      number: first(id, "doc-number"),
      kind: first(id, "kind"),
      date: date(first(id, "date")),
    })),
  };
}

export function formatImages(root: Node): Node {
  return {
    documents: find(root, "document-inquiry", "inquiry-result").flatMap((r) =>
      find(r, "document-instance").map((d) => ({
        type: d["@desc"],
        path: String(d["@link"] ?? "").replace(/^published-data\/images\//, ""),
        pages: Number(d["@number-of-pages"]),
        sections: find(d, "document-section").map((s) => `${s["@name"]}: ${s["@start-page"]}쪽부터`),
      })),
    ),
  };
}

function formatCpcItem(item: Node): Node {
  const children = find(item, "classification-item").map(formatCpcItem);
  return {
    symbol: first(item, "classification-symbol"),
    title: find(item, "class-title", "title-part").map((p) => first(p, "text")).filter(Boolean).join("; "),
    ...(children.length > 0 && { children }),
  };
}

export const formatCpc = (root: Node): Node => ({
  classifications: find(root, "classification-scheme", "cpc", "class-scheme", "classification-item").map(formatCpcItem),
});

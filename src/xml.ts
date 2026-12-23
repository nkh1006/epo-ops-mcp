import { XMLParser } from "fast-xml-parser";
import { UserError } from "./errors.js";

export type Node = Record<string, unknown>;

// 본문 안에 <b>, <sub> 같은 태그가 섞여 있어, 글자가 들어가는 요소는 통째로 받아 직접 태그를 뗀다.
const TEXT_ELEMENTS = ["claim-text", "p", "invention-title", "text", "heading", "pre"];

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false,
  stopNodes: TEXT_ELEMENTS.map((name) => `*.${name}`),
});

export function parseXml(xml: string): Node {
  try {
    const root = (parser.parse(xml) as Node)["world-patent-data"];
    if (typeof root === "object" && root !== null) return root as Node;
  } catch {
    // 아래에서 같은 안내를 한다
  }
  throw new UserError("EPO가 예상과 다른 응답을 보냈습니다.");
}

export function list(value: unknown): Node[] {
  if (value === undefined || value === null || value === "") return [];
  return (Array.isArray(value) ? value : [value]).map((v) => (typeof v === "object" && v !== null ? (v as Node) : { "#text": v }));
}

/** a > b > c 순서로 내려가며 모든 요소를 모은다. 한 개짜리와 여러 개짜리를 같은 방식으로 다룬다. */
export function find(node: unknown, ...path: string[]): Node[] {
  return path.reduce<Node[]>((nodes, key) => nodes.flatMap((n) => list(n[key])), list(node));
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function text(node: unknown): string {
  const raw = typeof node === "object" && node !== null ? (node as Node)["#text"] : node;
  return String(raw ?? "")
    .replace(/<\/(\w+:)?(p|claim-text|li|tr)>|<br\s*\/?>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, name: string) => {
      if (name.startsWith("#")) {
        const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : all;
      }
      return ENTITIES[name] ?? all;
    })
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    .trim();
}

export const first = (node: unknown, ...path: string[]): string => text(find(node, ...path)[0]);

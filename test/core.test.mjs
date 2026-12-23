import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { OpsClient } from "../dist/client.js";
import * as format from "../dist/format.js";
import { parseNumber, publicationPath } from "../dist/numbers.js";
import { createServer } from "../dist/server.js";
import { parseRetryAfter, serviceOf, Throttle } from "../dist/throttle.js";
import { parseXml, text } from "../dist/xml.js";

// 공식 문서의 응답 구조를 본뜬 가상 데이터
const wrap = (body) =>
  `<?xml version="1.0"?><ops:world-patent-data xmlns:ops="http://ops.epo.org" xmlns="http://www.epo.org/exchange" xmlns:reg="r" xmlns:cpc="c" xmlns:ftxt="f">${body}</ops:world-patent-data>`;
const id = (cc, no, kind, date) =>
  `<document-id document-id-type="epodoc"><doc-number>${cc}${no}</doc-number></document-id><document-id document-id-type="docdb"><country>${cc}</country><doc-number>${no}</doc-number><kind>${kind}</kind><date>${date}</date></document-id>`;
const doc = `<exchange-document family-id="1" country="EP" doc-number="9999999" kind="A1"><bibliographic-data>
<publication-reference>${id("EP", "9999999", "A1", "20240102")}</publication-reference>
<classifications-ipcr><classification-ipcr><text>H01M  10/  0525            A I</text></classification-ipcr></classifications-ipcr>
<patent-classifications><patent-classification><classification-scheme office="EP" scheme="CPCI"/><section>H</section><class>01</class><subclass>M</subclass><main-group>10</main-group><subgroup>0525</subgroup></patent-classification></patent-classifications>
<parties><applicants><applicant data-format="epodoc"><applicant-name><name>EXAMPLE CO [KR]</name></applicant-name></applicant><applicant data-format="original"><applicant-name><name>Example Co.</name></applicant-name></applicant></applicants></parties>
<invention-title lang="de">Beispiel</invention-title><invention-title lang="en">Example &amp; H<sub>2</sub>O</invention-title></bibliographic-data>
<abstract lang="en"><p>First.</p><p>Second.</p></abstract></exchange-document>`;

test("공보번호를 EPO 형식으로 맞춘다", () => {
  const path = (s) => publicationPath(parseNumber(s));
  assert.equal(path("EP1000000"), "publication/epodoc/EP1000000");
  assert.equal(path("ep 680812 a1"), "publication/docdb/EP.0680812.A1");
  assert.equal(path("EP.1000000.B1"), "publication/docdb/EP.1000000.B1");
  assert.equal(path("US 2020/0123456 A1"), "publication/docdb/US.2020123456.A1");
  assert.equal(path("US 11,123,456 B2"), "publication/docdb/US.11123456.B2");
  assert.equal(path("KR 10-2023-0012345 A"), "publication/docdb/KR.20230012345.A");
  assert.equal(path("KR 10-1234567 B1"), "publication/docdb/KR.101234567.B1");
  assert.throws(() => parseNumber("1000000"));
  assert.throws(() => parseNumber("EP1000000?x=1"));
});

test("본문 글자: 안쪽 태그의 순서를 지키고 엔티티를 바꾼다", () => {
  assert.equal(text("a <b>b</b> c&#x20AC; &lt;d&gt;"), "a b c€ <d>");
});

test("검색 결과와 서지를 정리한다", () => {
  const search = `<ops:biblio-search total-result-count="10000"><ops:search-result><exchange-documents>${doc}</exchange-documents></ops:search-result></ops:biblio-search>`;
  const out = format.formatSearch(parseXml(wrap(search)));
  assert.equal(out.total, 10000);
  assert.ok(out.note && out.limit);
  assert.deepEqual(out.results[0], {
    publication: "EP9999999A1 (2024-01-02)",
    familyId: "1",
    title: "Example & H2O",
    applicants: ["EXAMPLE CO [KR]"],
    inventors: [],
    application: undefined,
    priorities: [],
    cpc: ["H01M10/0525"],
    ipc: ["H01M10/0525"],
    abstract: "First.\nSecond.",
  });
});

test("청구항과 상세설명을 읽고 나눈다", () => {
  const full = (body) => parseXml(wrap(`<ftxt:fulltext-documents><ftxt:fulltext-document>${body}</ftxt:fulltext-document></ftxt:fulltext-documents>`));
  const claims = format.formatClaims(
    full(
      `<claims lang="DE"><claim><claim-text>1. Eins</claim-text></claim></claims><claims lang="EN"><claim><claim-text>1. A device: <claim-text>a part <b>x</b>; and</claim-text><claim-text>a lid.</claim-text></claim-text><claim-text>2. Two</claim-text></claim></claims>`,
    ),
  );
  assert.deepEqual(claims, { language: "EN", languages: ["DE", "EN"], claims: ["1. A device: a part x; and\na lid.", "2. Two"] });

  const desc = full(`<description lang="EN"><p num="1">aaaa</p><p num="2">bbbb</p><p num="3">cccc</p></description>`);
  assert.equal(format.formatDescription(desc, 1, 8).nextStart, 3);
  const last = format.formatDescription(desc, 3, 8);
  assert.equal(last.text, "cccc");
  assert.ok(!("nextStart" in last));
});

test("패밀리와 법적상태를 정리한다", () => {
  const legal =
    `<ops:legal code="AK " desc="OLD"><ops:L007EP>2000-05-17</ops:L007EP></ops:legal>` +
    `<ops:legal code="PG25" desc="LAPSED"><ops:L007EP>2004-01-31</ops:L007EP><ops:L500EP><ops:L501EP desc="Country">FR</ops:L501EP></ops:L500EP></ops:legal>`;
  const member = `<ops:family-member family-id="1"><publication-reference>${id("EP", "9999999", "B1", "20240102")}</publication-reference><priority-claim>${id("NL", "123", "A", "20200101")}</priority-claim>${legal}</ops:family-member>`;
  const root = parseXml(wrap(`<ops:patent-family>${member}</ops:patent-family>`));
  assert.deepEqual(format.formatFamily(root).members, [{ publication: "EP9999999B1 (2024-01-02)", application: undefined, priorities: "NL123A (2020-01-01)" }]);
  assert.deepEqual(format.formatLegal(root).events[0], { date: "2004-01-31", publication: "EP9999999B1", code: "PG25", event: "LAPSED", details: ["Country: FR"] });
});

test("등록원부를 정리한다", () => {
  const reg = (body) =>
    parseXml(wrap(`<ops:register-search><reg:register-documents><reg:register-document status="GRANTED">${body}</reg:register-document></reg:register-documents></ops:register-search>`));
  const biblio = reg(`<reg:bibliographic-data id="x"><reg:language-of-filing>nl</reg:language-of-filing></reg:bibliographic-data>`);
  assert.deepEqual(format.formatRegister(biblio, "biblio"), { status: "GRANTED", register: { "bibliographic-data": { "language-of-filing": "nl" } } });
  const events = reg(
    `<reg:events-data><reg:dossier-event><reg:event-date><reg:date>20000526</reg:date></reg:event-date><reg:event-code>1</reg:event-code><reg:event-text>Change</reg:event-text></reg:dossier-event></reg:events-data>`,
  );
  assert.deepEqual(format.formatRegister(events, "events").events, [{ date: "2000-05-26", code: "1", event: "Change" }]);
  const steps = reg(
    `<reg:procedural-data><reg:procedural-step procedure-step-phase="examination"><reg:procedural-step-code>RFEE</reg:procedural-step-code><reg:procedural-step-text>Renewal</reg:procedural-step-text><reg:procedural-step-date step-date-type="DATE_OF_PAYMENT"><reg:date>20011128</reg:date></reg:procedural-step-date></reg:procedural-step></reg:procedural-data>`,
  );
  assert.deepEqual(format.formatRegister(steps, "procedural-steps").steps, [{ phase: "examination", code: "RFEE", texts: ["Renewal"], dates: ["DATE_OF_PAYMENT: 2001-11-28"] }]);
});

test("이미지 목록, 번호 변환, CPC를 정리한다", () => {
  const images = parseXml(
    wrap(
      `<ops:document-inquiry><ops:inquiry-result><ops:document-instance link="published-data/images/EP/9/A1/fullimage" number-of-pages="12" desc="FullDocument"><ops:document-section name="CLAIMS" start-page="3"/></ops:document-instance></ops:inquiry-result></ops:document-inquiry>`,
    ),
  );
  assert.deepEqual(format.formatImages(images).documents, [{ type: "FullDocument", path: "EP/9/A1/fullimage", pages: 12, sections: ["CLAIMS: 3쪽부터"] }]);

  const converted = parseXml(
    wrap(
      `<ops:meta name="status" value="SUCCESS"/><ops:standardization><ops:output><ops:publication-reference><document-id document-id-type="epodoc"><doc-number>EP9</doc-number></document-id></ops:publication-reference></ops:output></ops:standardization>`,
    ),
  );
  assert.deepEqual(format.formatConversion(converted), { status: "SUCCESS", results: [{ format: "epodoc", country: "", number: "EP9", kind: "", date: "" }] });

  const item = (symbol, title, inner = "") =>
    `<cpc:classification-item><cpc:classification-symbol>${symbol}</cpc:classification-symbol><cpc:class-title><cpc:title-part><cpc:text scheme="ipc">${title}</cpc:text></cpc:title-part></cpc:class-title>${inner}</cpc:classification-item>`;
  const cpc = parseXml(wrap(`<ops:classification-scheme><ops:cpc><cpc:class-scheme>${item("A01", "FARM", item("A01B", "SOIL"))}</cpc:class-scheme></ops:cpc></ops:classification-scheme>`));
  assert.deepEqual(format.formatCpc(cpc).classifications, [{ symbol: "A01", title: "FARM", children: [{ symbol: "A01B", title: "SOIL" }] }]);
});

test("1분 한도: 짧은 대기만 허용하고, 최근 1분의 가장 낮은 값에 맞춘다", () => {
  let now = 1_000_000;
  const throttle = new Throttle(() => now);
  assert.equal(serviceOf("published-data/search/biblio"), "search");
  assert.equal(serviceOf("legal/publication/x"), "inpadoc");
  for (let i = 0; i < 4; i++) assert.equal(throttle.reserve("search"), 0);
  assert.throws(() => throttle.reserve("search"), /60초 뒤/);
  now += 55_000;
  assert.equal(throttle.reserve("search"), 5_000);

  const control = (value, retry) => throttle.update(new Headers({ "x-throttling-control": value, ...(retry && { "retry-after": retry }) }));
  const limit = () => throttle.status().requestsPerMinute.search;
  control("idle (search=green:30)");
  assert.equal(limit(), 30);
  control("busy (search=green:15)");
  control("idle (search=green:30)");
  assert.equal(limit(), 15);
  now += 60_000;
  control("idle (search=green:30)");
  assert.equal(limit(), 30);

  control("overloaded (images=black:0)", "60000");
  control("idle (images=green:200)");
  assert.throws(() => throttle.reserve("images"), /60초 뒤/);
  assert.equal(parseRetryAfter("60000"), 60_000);
  assert.equal(parseRetryAfter("30"), 30_000);
  assert.equal(parseRetryAfter(null), 60_000);
});

function fakeOps(handler) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push(url);
    if (url.endsWith("/auth/accesstoken")) return Response.json({ access_token: `t${calls.length}`, expires_in: "1199" });
    return handler(url, init);
  };
  return { calls, client: new OpsClient({ key: "KEY", secret: "SECRET" }, fetchFn) };
}

test("토큰: 동시에 한 번만 받고, 만료되면 한 번만 다시 받는다", async () => {
  const same = fakeOps(() => new Response("ok"));
  await Promise.all([same.client.xml("family/a"), same.client.xml("family/b")]);
  assert.equal(same.calls.filter((u) => u.endsWith("accesstoken")).length, 1);

  let n = 0;
  const expired = fakeOps(() => (n++ === 0 ? new Response("", { status: 401 }) : new Response("ok")));
  assert.equal(await expired.client.xml("family/a"), "ok");
  const always = fakeOps(() => new Response("", { status: 401 }));
  await assert.rejects(always.client.xml("family/a"), /401/);
});

test("오류를 구분해 안내하고, 캐시 응답의 사용량은 무시한다", async () => {
  const quota = fakeOps(() => new Response("", { status: 403, headers: { "x-rejection-reason": "RegisteredQuotaPerWeek" } }));
  await assert.rejects(quota.client.xml("family/a"), /RegisteredQuotaPerWeek/);
  await assert.rejects(fakeOps(() => new Response("", { status: 404 })).client.xml("family/a"), /자료가 없습니다/);
  const broken = fakeOps(() => {
    throw new Error("SECRET");
  });
  await assert.rejects(broken.client.xml("family/a"), (e) => !e.message.includes("SECRET"));

  let hit = false;
  const usage = fakeOps(() => new Response("ok", { headers: { "x-registeredquotaperweek-used": hit ? "999" : "5", ...(hit && { "cf-cache-status": "HIT" }) } }));
  await usage.client.xml("family/a");
  hit = true;
  await usage.client.xml("family/a");
  assert.equal(usage.client.usage().weeklyBytesUsed, 5);
});

test("MCP로 도구를 부른다", async () => {
  const { client: ops, calls } = fakeOps((url) =>
    url.includes("/images/") ? new Response("%PDF-1.4") : new Response(wrap(`<exchange-documents>${doc}</exchange-documents>`)),
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([createServer(ops).connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 12);
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint));

  const biblio = await client.callTool({ name: "epo_get_biblio", arguments: { number: "EP9999999A1" } });
  assert.match(biblio.content[0].text, /EXAMPLE CO/);
  assert.equal(calls.at(-1), "https://ops.epo.org/3.2/rest-services/published-data/publication/docdb/EP.9999999.A1/biblio");

  const page = await client.callTool({ name: "epo_get_image_page", arguments: { path: "EP/9999999/A1/fullimage", page: 2 } });
  assert.equal(page.content[1].resource.mimeType, "application/pdf");
  assert.match(calls.at(-1), /fullimage\?Range=2$/);

  assert.ok((await client.callTool({ name: "epo_get_image_page", arguments: { path: "EP/1/A1/other" } })).isError);
  assert.ok((await client.callTool({ name: "epo_get_register", arguments: { number: "US11123456B2" } })).isError);
  await client.close();
});

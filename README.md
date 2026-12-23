# epo-ops-mcp

전 세계 특허를 AI에서 조회하는 MCP 서버입니다. 유럽특허청(EPO)의 공개 API인 **Open Patent Services(OPS) 3.2**를 씁니다.

- **내 키로 직접 조회:** 인증키는 내 PC의 `.env`에만 있고 EPO에만 전송됩니다. 중간 서버가 없습니다.
- **읽기 좋게 정리:** 깊고 긴 EPO 응답에서 필요한 값만 골라 AI에 넘깁니다.
- **호출 한도 자동 조절:** EPO가 알려 주는 1분 허용 횟수에 맞춰 호출합니다.
- **조회 전용:** 출원이나 수정 기능이 없습니다.

## 설치

Node.js 22 이상이 필요합니다.

```bash
git clone https://github.com/nkh1006/epo-ops-mcp.git
cd epo-ops-mcp
npm install
npm run build
```

## 인증키 설정

1. [developers.epo.org](https://developers.epo.org)에 가입합니다.
2. **My Apps**에서 앱을 등록하고 Consumer Key와 Consumer Secret을 받습니다.
3. `.env.example`을 `.env`로 복사하고 두 값을 넣습니다.

| 변수 | 설명 |
|---|---|
| `EPO_CONSUMER_KEY` | Consumer Key |
| `EPO_CONSUMER_SECRET` | Consumer Secret |

> `.env`는 `.gitignore`에 들어 있습니다. 키를 이슈나 커밋에 올리지 마세요.

## 연결

**Claude Code**

```bash
claude mcp add epo-ops -- node /절대경로/epo-ops-mcp/dist/index.js
```

**Claude Desktop** (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "epo-ops": {
      "command": "node",
      "args": ["/절대경로/epo-ops-mcp/dist/index.js"]
    }
  }
}
```

## 도구

| 도구 | 기능 |
|---|---|
| `epo_search_patents` | 전 세계 특허 검색 (CQL 검색식) |
| `epo_get_biblio` | 명칭·출원인·발명자·우선권·분류·초록 |
| `epo_get_claims` | 청구항 전문 |
| `epo_get_description` | 상세설명 (문단 단위로 이어 읽기) |
| `epo_get_family` | INPADOC 패밀리 |
| `epo_get_legal_events` | 각국 법적상태 이력 |
| `epo_get_register` | EP 등록원부 (상태·공고 사건·심사 절차·단일특허) |
| `epo_convert_number` | 번호 형식 변환 |
| `epo_list_images` | 공보 원문과 도면 목록 |
| `epo_get_image_page` | 공보 원문이나 도면을 한 쪽씩 PDF로 받기 |
| `epo_get_cpc` | CPC 분류기호의 뜻 |
| `epo_get_usage` | 데이터 사용량과 현재 호출 한도 |

번호는 `EP1000000`, `EP1000000B1`, `US 2020/0123456 A1`, `KR 10-2023-0012345 A`처럼 적으면 EPO 형식으로 바꿔 줍니다.

## 질문 예시

- "삼성이 2024년에 공개한 전고체 전지 특허 찾아줘"
- "EP1000000B1 청구항 1항을 한국어로 설명해줘"
- "이 특허가 어느 나라에 출원됐는지 패밀리로 정리해줘"
- "EP1000000은 어느 나라에서 효력이 없어졌어?"

## 제한사항

2026년 12월에 확인한 내용이며 EPO가 바꿀 수 있습니다.

### 사용량과 요금

| 항목 | 한도 |
|---|---|
| 무료 사용량 | 1주일에 4GB (월요일 0시부터 일요일 24시까지, GMT) |
| 4GB 초과 | 연간 구독 필요 (EUR 2,800) |
| 전송 속도 | 약 1Mbit/s, 1시간에 약 450MB |

한도를 넘으면 EPO가 요청을 거절합니다. 현재 사용량은 `epo_get_usage`로 볼 수 있습니다.

### 1분 호출 횟수

서비스마다 따로 정해져 있고, **EPO 서버가 붐비면 줄어듭니다.** 아래는 공식 문서의 예시입니다.

| 서비스 | 한가할 때 | 붐빌 때 | 해당 도구 |
|---|---|---|---|
| search | 30 | 5 | 검색 |
| inpadoc | 60 | 30 | 패밀리, 법적상태 |
| retrieval | 200 | 50 | 서지, 청구항, 상세설명, 이미지 목록 |
| images | 200 | 50 | 이미지 받기 |
| other | 1,000 | 1,000 | 등록원부, 번호 변환, CPC |

이 서버는 허용 횟수의 90%까지만 씁니다. 10초 안에 자리가 나면 기다렸다가 호출하고, 더 오래 걸리면 몇 초 뒤에 다시 시도할지 알려 줍니다. 특히 **붐빌 때 검색은 1분에 4번 정도**만 할 수 있습니다.

호출 횟수는 실행 중인 서버마다 따로 셉니다. 같은 키로 여러 개를 동시에 켜면 한도를 넘을 수 있습니다.

### 검색

- 한 검색식으로 볼 수 있는 결과는 **앞의 2,000건까지**입니다. 더 많으면 기간이나 분류로 조건을 나누세요.
- 전체 건수는 10,000까지만 셉니다. 10,000건으로 나오면 실제로는 더 많을 수 있습니다.
- 이 서버는 한 번에 최대 25건을 가져옵니다.

### 청구항과 상세설명

아래 국가와 기관의 문헌만 전문이 제공됩니다. **한국·미국·일본·중국 문헌은 없습니다.**

> EP, WO, AT, BE, BG, CA, CH, CY, CZ, DK, EE, ES, FR, GB, GR, HR, IE, IT, LT, LU, MC, MD, ME, NO, PL, PT, RO, RS, SE, SK

목록에 있는 국가라도 오래된 문헌은 전문이 없을 수 있습니다. 이럴 때는 같은 패밀리의 EP나 WO 문헌을 찾아 읽는 방법이 있습니다.

### 데이터의 정확성

- 패밀리와 법적상태는 각국 특허청이 보낸 자료를 모은 것이라 늦거나 빠진 내용이 있을 수 있습니다.
- 등록원부는 EP 특허만 조회합니다.
- 권리의 존속 여부나 기한처럼 중요한 판단은 해당 특허청에서 다시 확인하세요.

### 데이터 이용 조건

EPO 약관은 받은 데이터를 자신의 제품이나 서비스에 넣어 제공하는 것은 허용하지만, **데이터 자체를 그대로 공개하거나 배포하는 것은 금지**합니다. 사용하기 전에 아래 문서를 확인하세요.

- [OPS 안내와 요금](https://www.epo.org/en/searching-for-patents/data/web-services/ops)
- [OPS 이용약관](https://www.epo.org/en/service-support/ordering/terms-and-conditions/ops-terms-and-conditions)
- [공정 이용 기준(Fair use charter)](https://www.epo.org/en/service-support/ordering/fair-use)
- [OPS 3.2 공식 문서(PDF)](https://link.epo.org/web/web-services/ops/en-ops-v3.2-documentation-version-1.3.21.pdf)

유럽특허청과 관련이 없는 비공식 프로젝트입니다.

## 개발

```bash
npm test
```

테스트는 인증키 없이 가상 데이터로 실행되며, 실제 API는 호출하지 않습니다.

## 라이선스

[MIT](LICENSE). 이 라이선스는 코드에만 적용되고, EPO에서 받은 데이터에는 EPO 약관이 적용됩니다.

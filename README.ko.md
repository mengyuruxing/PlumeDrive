[简体中文](./README.md) · [繁體中文](./README.zh-TW.md) · [English](./README.en.md) · [日本語](./README.ja.md) · [한국어](./README.ko.md) · [Español](./README.es.md) · [Français](./README.fr.md) · [Deutsch](./README.de.md) · [Русский](./README.ru.md) · [Português (Brasil)](./README.pt-BR.md)

# PlumeDrive 🪶

> **드라이브를 한마디로.** 오픈소스 멀티 드라이브 통합 로그인, 공유 링크 분석 고속 다운로드, 네이티브 AI MCP 워크스페이스.

PlumeDrive는 완전히 오픈소스(**AGPL-3.0-or-later**)인 로컬 우선 데스크톱/서비스 애플리케이션입니다:
- **PanTools의 멀티 드라이브 워크플로우를 재현하고 업그레이드**: 하나의 화면에서 여러 드라이브와 여러 계정을 통합 관리하고, 일괄 저장(전송), 계정 간 검색, 링크 감시 후 자동 저장을 지원하며, AI가 원클릭으로 호출할 수 있는 표준 MCP 서비스를 내장했습니다.
- **오픈소스 「YunX(雲析)」의 분석·다운로드 엔진을 이식**: Quark, UC, Xunlei, Baidu, Aliyun Drive(Alipan), 123Pan, 115, Tianyi Cloud(189), 139 Cloud, Lanzou, iLanzou, Guangya, Google Drive, OneDrive 등의 공유 링크 분석을 지원합니다(알고리즘은 [CYQawa/YunX](https://github.com/CYQawa/YunX)와 [tidain/YunX-Desktop](https://github.com/tidain/YunX-Desktop)에서 이식). 자체 개발한 멀티스레드 Range 분할 이어받기 다운로드 엔진과 결합해 파일을 내 PC 디스크에 바로 저장합니다. 일반 HTTP/HTTPS 직접 링크도 파일 이름, 크기, 이어받기 가능 여부를 자동 인식해 바로 다운로드합니다.
- **「F12를 직접 열 필요 없는」 로그인 경험**(Electron 데스크톱판): 「웹 로그인」을 누르면 해당 드라이브의 **공식 로그인 페이지**가 팝업으로 열립니다. QR 코드 스캔이나 계정으로 로그인하면 프로그램이 Cookie를 자동으로 잡아내고 백엔드 검증 후 암호화해 저장합니다. 또한 **화면 내 QR 코드 로그인**, OAuth 이동 로그인, Cookie/Token 수동 붙여넣기, 로컬 [OpenList](https://github.com/OpenListTeam/OpenList) 브리지 연결(OpenList에 마운트된 40개 이상의 저장소를 그대로 가져옴)도 지원합니다.
- **Apple 스타일 유리 질감 동적 디자인**: 여러 겹의 반투명 프로스트 재질, 배경 흐르는 빛, 안쪽 하이라이트 굴절 테두리, 섬세한 입자 질감, Apple 스타일 Spring 물리 모션과 GSAP 파도식 등장 효과를 사용하며, 라이트/다크 테마와 여러 오로라 색상 조합을 지원합니다.
- **10개 언어 UI와 README**: 간체 중국어, 번체 중국어, 영어, 일본어, 한국어, 스페인어, 프랑스어, 독일어, 러시아어, 브라질 포르투갈어를 내장했습니다. 「확장 및 설정」→「표시 언어」에서 원클릭으로 바꾸면 자동으로 저장되며, 시스템 트레이 메뉴, 시스템 대화상자, 내장 로그인 창과도 동기화됩니다.
- **온라인 업데이트 확인과 원클릭 업데이트**: 「확장 및 설정」 페이지의 버전·온라인 업데이트 카드에서 GitHub 공식 Release의 새 버전을 확인합니다. Windows 포터블판은 SHA-256 검증 후 자동 백업하고 프로그램 파일을 원클릭으로 교체해 재시작함으로써 업데이트를 마칩니다(계정, 설정, 다운로드한 파일은 그대로 유지). 소스/Web 모드에서는 `git pull` 안내만 보여줄 뿐 소스 폴더를 절대 덮어쓰지 않습니다.

## 홍보 영상

[![PlumeDrive 홍보 영상 커버](docs/assets/promo-cover.jpg)](https://www.bilibili.com/video/BV1xjSYz5EMm)

> 📺 Bilibili 세로형 홍보 영상(35초, 중국어): [오픈소스 작은 도구를 만들어 AI가 드라이브 파일을 직접 다운로드하게 했더니 더 이상 손으로 옮길 필요가 없어졌습니다](https://www.bilibili.com/video/BV1xjSYz5EMm)
> 화면 속 분석 목록은 예시 데이터이고, 다운로드 작업은 로컬 실측이며, AI 대화는 연출입니다. 음색은 오픈소스 「大肥魚 MeloTTS」 음색을 바탕으로 IndexTTS2 제로샷 음성 복제로 합성했습니다(尹紫鹭幻想社 / CC BY-NC 4.0, 비상업적 용도만 가능).

## 함께 만들기

함께 만들어 가요! 이 프로젝트는 **커뮤니티 주도** 오픈소스이며 Issue, PR, 문서, 테스트, 플랫폼 회귀 샘플이 모두 똑같이 소중합니다:

- 🐞 **버그 신고 / 링크 분석 실패 신고 / 기능 제안**: [Issues](https://github.com/mengyuruxing/PlumeDrive/issues/new/choose)의 템플릿을 사용해 주세요(⚠️ 개인 정보를 가려 주세요. 실제 Cookie, Token, 비밀번호를 올리지 마세요);
- 💬 **질문, 설정 공유, 투표, 아이디어**: [Discussions](https://github.com/mengyuruxing/PlumeDrive/discussions)에 참여해 주세요;
- 🗺️ **다음에 할 일**: [ROADMAP.md](./ROADMAP.md)를 참고하세요(`good first issue` / `help wanted` 라벨이 붙은 항목이 첫 기여에 가장 좋습니다);
- 🤝 **PR 제출 전**: [CONTRIBUTING.md](./CONTRIBUTING.md)(개발 환경, 새 드라이브 어댑터 추가 방법, 코드 구조, 라이선스 설명)를 읽어 주세요;
- 🔒 **협업 방식과 권한 범위**: 이 프로젝트는 **메인테이너 책임제**입니다. 외부 기여는 Issue, Discussions, Fork + PR로 참여하며, 저장소 쓰기 권한과 병합 결정권은 메인테이너에게만 있습니다. `main`에는 브랜치 보호가 켜져 있습니다(PR 필수, 메인테이너 승인 필수, 강제 푸시/삭제 금지). 자세한 내용은 [GOVERNANCE.md](./GOVERNANCE.md)를 보세요;
- 🛡️ **보안 취약점**: 공개 Issue로 올리지 말고 [SECURITY.md](./SECURITY.md)에 따라 비공개로 신고해 주세요;
- 📜 **행동 강령**: [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).

## AI에서 쓰기(MCP 연동)

「AI · MCP 연동」 페이지를 열고 MCP 서비스를 켜세요(기본값 `http://127.0.0.1:18923/mcp`):
1. **「OpenCode 전역 설정 원클릭 쓰기」**를 클릭합니다(OpenCode V2 공식 `mcp.servers` 형식으로 `~/.config/opencode/opencode.json`에 병합해 쓰고, OAuth를 끄며, 도구를 바로 공개하고 원본 파일을 자동으로 백업합니다). **OpenCode는 설정을 자동 핫리로드하므로 재시작이 필요 없습니다**. 세션에서 `/mcps` 또는 `/reload`를 입력하면 연결 상태를 볼 수 있습니다;
2. 또는 OpenCode(stdio), Claude(`type: "http"`), Cursor 탭으로 전환해 해당 형식의 설정 JSON을 각 클라이언트 설정 파일에 수동으로 복사해 넣습니다.
3. **프롬프트를 손으로 쓸 필요가 없습니다**: MCP 서버는 핸드셰이크 때 표준 `instructions` 필드로 라우팅 및 경계 규칙을 간결하게 AI에 자동 전달합니다("이 PC에 다운로드"와 "드라이브에 저장" 구분, 먼저 `parse_share`로 `parseId` 획득, `targetDir`을 생략하면 기본 다운로드 폴더 사용, 사용자에게 Cookie를 요구하지 않음 등). 세부 파라미터는 각 도구의 `description`에 있습니다.

AI가 호출할 수 있는 도구(**12개**, 자동으로 `plumedrive_` 접두사가 붙으며 용도별로 구분):
- **계정 및 분석**: `list_accounts`(`includeProviders=true`이면 지원 드라이브, 기능, 계정 수도 반환) · `parse_share`(공유 링크/문구를 분석해 파일 목록과 `parseId` 반환. `mode="detect"`이면 링크, 마그넷, 추출 코드만 인식) · `list_share_folder`;
- **이 PC로 다운로드**: `download_share_to_local`(공유 파일을 로컬 디스크로 직접 다운로드, 폴더는 재귀 확장하며 로컬 경로 반환) · `download_direct`(HTTP/HTTPS 직접 링크를 로컬로 다운로드) · `download_drive_files`(로그인된 드라이브의 파일을 로컬로 다운로드);
- **드라이브에 저장(로컬로 다운로드하지 않음)**: `save_share_to_cloud`(공유 파일을 로그인된 드라이브 계정 폴더로 저장);
- **내 드라이브 탐색 및 검색**: `list_drive_files` · `search_drive_files`;
- **작업 및 로그인**: `get_download_tasks` · `control_download_task` · `get_account_help`.

> 도구 구성은 14개에서 12개로 정리했습니다: `detect_links`는 `parse_share(mode="detect")`로, `list_providers`는 `list_accounts(includeProviders=true)`로 통합했고, `download_share` / `save_share`는 "로컬로 다운로드"와 "드라이브에 저장"을 명확히 구분하기 위해 `download_share_to_local` / `save_share_to_cloud`로 이름을 바꿨습니다. 기존 도구 이름은 숨겨진 호환 별칭으로 계속 호출할 수 있으며(기존 반환 형태 유지), `tools/list`에는 더 이상 표시되지 않습니다.

## 다운로드 및 설치(Windows 설치 불필요 포터블)

개발 환경을 설정하고 싶지 않다면 **[Releases 페이지](https://github.com/mengyuruxing/PlumeDrive/releases/latest)**에서 최신 `PlumeDrive-x.x.x-Windows-x64-Portable.zip`을 바로 받으세요:

1. 통째로 압축을 풀어 원하는 폴더에 둔 뒤 **`PlumeDrive\PlumeDrive.exe`**를 더블클릭하면 실행됩니다(Node.js나 별도 런타임이 필요 없습니다);
2. 처음 열 때 Windows SmartScreen 「Windows에서 PC를 보호했습니다」 경고가 뜨면 「추가 정보」→「실행」을 누르세요(순수 로컬 오프라인 빌드이고 유료 코드 서명 인증서를 사지 않아서 뜨는 정상적인 안내입니다);
3. 로그인한 드라이브 계정은 기본적으로 시스템 `%APPDATA%\PlumeDrive 云羽` 폴더에 암호화 저장됩니다. 왼쪽 아래 「기본 다운로드 위치 → 수정」에서 파일을 저장할 폴더를 지정할 수 있습니다;
4. **온라인 업데이트**: 「확장 및 설정」→「버전 및 온라인 업데이트」에서 「업데이트 확인」을 누르고, 새 버전이 있으면 「원클릭으로 vX.Y.Z 업데이트」를 눌러 확인하세요. 프로그램이 공식 포터블 패키지를 자동으로 내려받고, GitHub Release가 제공하는 SHA-256 해시를 강제로 검증하고, 이전 버전을 데이터 폴더의 `update-backup-*` 하위 폴더에 백업한 뒤 종료하고 `PlumeDrive.exe`와 `resources`를 교체해 자동 재시작합니다. 계정 저장소(`vault.json` / `.vault-key`), 설정, 다운로드 폴더는 처음부터 끝까지 전혀 수정되지 않습니다;
5. 소스 코드나 `pnpm start`로 실행할 때는 업데이트 확인이 최신 버전을 알려주고 `git pull` 또는 Releases로 안내할 뿐, 포터블 패키지로 소스를 덮어쓰지 않습니다;
6. 포터블판은 선택적 실행 인자 `--plume-user-data-dir=<폴더>`로 별도 데이터 폴더를 지정할 수 있어 다중 실행 격리나 테스트에 편리합니다.

## 빠른 시작(소스 개발)

환경 요구 사항: Node.js ≥ 22.19(24 권장), pnpm ≥ 10.26(12 권장. 저장소는 `engines.pnpm`에 `>=10.26.0`을 명시하고 `allowBuilds`를 설정해 두었습니다).

```bash
pnpm install
# 백엔드 코어(127.0.0.1:8787)와 Vite 프론트 개발 서버(127.0.0.1:5173)를 동시에 시작
pnpm dev
# 브라우저에서 http://127.0.0.1:5173 열기
```

### 데스크톱판(Electron)

가장 쉬운 방법은 저장소 루트에서 **`启动云羽桌面版.cmd`**를 더블클릭하는 것입니다. 또는 다음을 실행하세요:

```bash
pnpm desktop
```

빌드 산출물이 빠져 있는지 자동으로 확인하고(없으면 먼저 `pnpm build` 실행) 데스크톱 창을 띄웁니다(창을 닫으면 시스템 트레이로 최소화되며, 트레이 아이콘을 우클릭해 종료할 수 있습니다).

**설치 불필요 포터블 패키지 만들기(완전한 로컬 오프라인 빌드, 서명 도구 다운로드 불필요)**:

```bash
pnpm dist
# 산출물:
#   release/PlumeDrive/PlumeDrive.exe                        — 압축만 풀면 바로 실행되는 폴더
#   release/PlumeDrive-0.3.2-Windows-x64-Portable.zip        — 바로 다른 사람에게 배포할 수 있는 압축 파일

# 격리된 출력 폴더에 빌드(release\ 아래 실행 중인 PlumeDrive를 닫거나 덮어쓰지 않음):
node scripts/build-portable.mjs --out D:\Temp\plume-portable-test
```

> 회사 프록시나 백신 루트 인증서 때문에 GitHub에서 Electron 바이너리를 내려받거나 드라이브 API를 호출할 때 인증서 검증 문제가 생기면 시스템 환경 변수 `NODE_USE_SYSTEM_CA=1`을 설정한 뒤 다시 시도해 보세요.

## 테스트와 다운로드 엔진 회귀 검증

```bash
pnpm check              # 한 번에 검사: 전체 타입 체크 + 단위 테스트(PR 제출 전 권장)
pnpm typecheck          # 전체 TypeScript 타입 체크
pnpm test               # Vitest 단위 테스트: 멀티스레드 Range 해시 검증, 추출 코드 인식, Vault 암호화, 123 공식 서명 벡터, 온라인 업데이터, 다운로드 진행률 보고, 버전 배지 가드, 다국어 사전·README 일치 가드 등
pnpm build              # 프론트엔드, 단일 파일 백엔드 코어, 데스크톱 셸 빌드
pnpm test:downloads     # 코어를 먼저 번들한 뒤 격리된 다운로드 전체 시나리오 테스트 실행(실제 계정 저장소나 기본 폴더를 건드리지 않음)
```

`pnpm test:downloads`가 다루는 범위: 멀티스레드 Range 분할 바이트 단위 SHA-256 검증, 이름 중복 시 자동 `(1)` 변경, `targetDir` 미지정 시 기본 다운로드 폴더(중국어 경로) 사용, 서버가 Range를 지원하지 않을 때 단일 스트림으로 대체, 중국어·특수문자 파일 이름, 일시정지 시 생긴 `.plume.json` 이어받기 정보로 해시가 같아질 때까지 이어받기, 취소와 실패 후 재시도, 동시 작업 수 상한, 로컬 WebDAV / OpenList 서비스의 계정 생성 인증·폴더 계층을 유지하는 재귀 다운로드, Aliyun Drive(공유 분석·추출 코드·하위 폴더·다운로드·저장·계정 검증·Cookie 붙여넣기 로그인·기본 targetDir=0 정규화), Tianyi Cloud(공유 코드/추출 코드·로그인 리스크 제어·공유 다운로드 명확 안내), Google Drive(폴더 분석·하위 폴더·단일 파일 HEAD 메타데이터), OneDrive(1drv.ms 단축 링크·하위 폴더·다운로드 검증) 및 일반 직접 링크의 오프라인 합성 mock. 또한 실제 MCP Streamable HTTP 호출로 `download_direct` / `download_drive_files` / `get_download_tasks` / `control_download_task`를 호출해 `localPath`가 반환되는지 검증합니다.

> `pnpm test:downloads`는 먼저 `node scripts/bundle-core.mjs`를 자동 실행합니다(따로 `pnpm build:bundle`만 실행하면 됨). 환경 변수 `PLUME_SUITE_USE_PORTABLE=1`을 설정한 경우에만 `release/` 안의 예전 복사본을 씁니다.
> 새로 추가된 드라이브 API는 테스트 중 `setHttpContext`로 fetch를 로컬 mock에 연결해 호출하므로 실제 Aliyun Drive, Tianyi Cloud, Google Drive, OneDrive 서버에 접속하지 않으며 실제 계정이나 Cookie, Token도 필요 없습니다.
> 의존성 설치는 pnpm 12의 `allowBuilds` 설정을 쓰므로(`pnpm-workspace.yaml` 참고) `pnpm install` / `pnpm check` / `pnpm test:downloads`를 바로 실행하면 되고 `--config.verify-deps-before-run=false`는 필요 없습니다.

## 보안 및 규정 준수

- **자격 증명 로컬 암호화**: 계정 Cookie / Token은 AES-256-GCM으로 암호화해 로컬 데이터 폴더에 저장합니다(데스크톱판은 시스템 `safeStorage`를 우선 사용). 제3자 서버로 절대 내보내지 않으며 화면과 로그에는 가려진 형태만 보여줍니다.
- **로컬 루프백 주소만 수신**: 기본적으로 `127.0.0.1`에 바인딩하고 Host 헤더를 검사해 DNS 리바인딩을 막습니다. MCP 포트는 선택적으로 Bearer Token 보호를 켤 수 있습니다.
- **일반 직접 링크는 내부망 주소를 기본 거부**: 직접 링크 분석과 다운로드(`/api/download/url`, MCP `download_direct`, 직접 링크 공유 다운로드, 다운로더의 단계별 리다이렉트 포함)는 `127.0.0.1`, LAN, 링크 로컬, 클라우드 메타데이터 주소 및 `[::ffff:7f00:1]` 같은 IPv4-mapped IPv6 형태를 기본으로 거부합니다. NAS나 로컬 주소는 「확장 및 설정」에서 「내부망 직접 링크 허용」을 직접 켰을 때만 허용합니다. 탐색 응답 본문은 최대 2KB만 읽고 취소하며 웹 페이지(HTML)는 파일로 취급하지 않습니다. 호스트 이름은 글자 그대로만 검사하고 DNS 조회를 하지 않으므로 DNS가 내부 IP를 가리키는 경우(예: `127.0.0.1.sslip.io`나 rebinding)는 알려진 잔여 위험으로 남습니다. 로컬 서비스는 항상 루프백 주소에서만 수신하게 유지하세요.
- **속도 제한이나 멤버십 권한 우회를 하지 않음**: 이 프로젝트는 다운로드 속도를 올리거나 저장/전송 한도를 넘는 기능을 제공하지 않습니다. 비회원 속도 제한이나 공유 다운로드 할당량 같은 규칙은 각 드라이브 공식이 정하며, 이 도구는 본인 계정의 합법적인 권한 범위 안에서 손으로 하던 작업을 대신할 뿐입니다.
- **계정 리스크 통제 위험**: 비공식 Cookie/API 호출은 드라이브의 리스크 통제를 유발할 수 있습니다(특히 Baidu. YunX 공식도 Baidu에는 사용을 권장하지 않는다고 명시). 공식 OAuth/Open API 드라이버(115 Open, 123 Open, OpenList 공식 드라이버 등)를 우선 쓰고, 다운로드 권한이 있는 콘텐츠만 받으세요.

## 라이선스

이 프로젝트 전체는 **GNU AGPL-3.0-or-later**로 오픈소스 공개됩니다(`LICENSE`와 `NOTICE` 참고).
분석과 다운로드 전략의 일부가 AGPL-3.0인 YunX-Desktop 프로젝트에서 이식되었기 때문에, 배포하거나 네트워크로 서비스를 제공하는 파생 수정판 역시 AGPL-3.0에 따라 완전한 소스 코드를 공개해야 합니다.

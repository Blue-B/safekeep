# Safekeep: 암호화 탭 및 세션 관리자

[English](README.md) | [한국어](README.ko.md)

[![Chrome 웹스토어](https://img.shields.io/badge/Chrome%20Web%20Store-설치-blue?logo=google-chrome)](https://chromewebstore.google.com/detail/idilkfhikhppjciebljbfeejidkfalmd)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Manifest-v3-green.svg)](https://developer.chrome.com/docs/extensions/mv3/)
[![GitHub](https://img.shields.io/badge/GitHub-Open%20Source-lightgrey?logo=github)](https://github.com/Blue-B/safekeep)

Safekeep은 열려 있는 브라우저 창과 탭을 저장하고 나중에 복원합니다. 계정 없이 로컬에서 사용할 수 있습니다. 기기 간 동기화를 켜면 암호화된 세션을 사용자가 소유한 비공개 GitHub Gist에 저장합니다. Safekeep이 운영하는 서버나 별도 계정은 없습니다.

![Safekeep 화면](docs/assets/safekeep-overview-ko.png)

## 기능

- 열려 있는 모든 창과 탭 저장
- 전체 세션 또는 선택한 탭 복원
- 창 구성, 탭 순서, 고정 상태 보존
- 제목이나 URL로 저장된 탭 검색
- URL 전체 복사, 선택 URL 복사(한 줄에 하나씩)
- 시크릿 창은 따로 저장하고 복원할 때도 시크릿 창으로 열기
- 탭 그룹 복원(허용하면 그룹 이름과 색까지)
- 세션 단일 삭제와 일괄 삭제
- 1분에서 60분 간격의 선택적 자동 저장
- 설정 없이 사용하는 로컬 모드
- 비공개 GitHub Gist를 이용한 암호화 동기화
- Chrome, Chromium, Chromium 기반 Edge 지원

Ctrl+S는 확장 프로그램 팝업이 열려 있을 때만 작동합니다. 탭 썸네일은 아직 저장하지 않습니다.

## 구조

```text
팝업과 설정 화면
        |
        v
Manifest V3 백그라운드 서비스 워커
        |
        +---- Chrome 확장 프로그램 로컬 저장소
        |
        +---- GitHub Gist API, 동기화를 켠 경우
```

요청 권한은 `tabs`, `storage`, `alarms`입니다. 호스트 권한은 `https://api.github.com/*`만 사용합니다. 방문한 웹페이지에 콘텐츠 스크립트를 삽입하지 않습니다.

## 설치

[Chrome 웹스토어에서 Safekeep 설치](https://chromewebstore.google.com/detail/idilkfhikhppjciebljbfeejidkfalmd)

직접 설치하려면 저장소를 내려받고 `chrome://extensions/`에서 개발자 모드를 켠 다음 압축해제된 확장 프로그램을 로드합니다.

## 로컬 모드

설정 없이 바로 사용할 수 있습니다. 세션은 현재 브라우저 프로필의 `chrome.storage.local`에 저장됩니다. 자동 저장은 사용자가 설정에서 켜기 전까지 비활성화됩니다.

## GitHub Gist 동기화

모든 기기에 다음 두 값을 입력해야 합니다.

1. `gist` 권한만 부여한 GitHub Personal Access Token
2. 모든 기기에서 동일하게 사용할 12자 이상의 동기화 암호

32자 이상의 무작위 암호를 비밀번호 관리자에서 생성하는 방식을 권장합니다.

GitHub 설정의 Developer settings, Personal access tokens, Tokens (classic)에서 토큰을 만들고 `gist` 권한만 선택합니다. Safekeep 설정에서 토큰과 동기화 암호를 함께 저장합니다.

두 번째 기기에서는 같은 GitHub 계정의 토큰과 같은 동기화 암호를 입력합니다. Safekeep이 기존 `tab-sessions.json` Gist를 찾아 브라우저 안에서 복호화합니다.

동기화 암호를 잃으면 저장된 세션을 복호화할 수 없습니다. 토큰이 노출되면 GitHub에서 즉시 폐기하고 새 토큰을 발급해야 합니다.

## 암호화와 데이터 저장

새 클라우드 데이터는 AES-256-GCM으로 암호화합니다. PBKDF2-SHA-256, 무작위 salt, 310,000회 반복으로 동기화 암호에서 암호화 키를 생성합니다. 암호화와 복호화는 GitHub로 데이터를 보내기 전에 확장 프로그램 내부에서 처리합니다.

GitHub 토큰과 동기화 암호는 백그라운드 동기화를 위해 Chrome 확장 프로그램의 로컬 저장소에 보관합니다. 동기화 암호를 GitHub나 Safekeep 서버로 전송하지 않습니다. Chrome 확장 프로그램 저장소는 비밀번호 관리자가 아니므로 운영체제 계정과 브라우저 프로필을 보호해야 합니다.

기존 브라우저는 로컬에 남아 있는 이전 키로 구형 Gist를 읽을 수 있습니다. 새 기기를 추가하기 전에 기존 브라우저에서 동기화 암호를 설정하고 한 번 저장해야 합니다. 저장에 성공하면 현재 PBKDF2 형식으로 이전됩니다.

## 제한 사항

- 새 기기에서 기존 Gist를 찾을 때 최근에 갱신된 Gist 100개를 확인합니다.
- 두 기기가 정확히 동시에 저장하면 마지막 원격 변경을 덮어쓸 수 있습니다.
- `chrome://` 같은 브라우저 내부 URL은 복원할 수 없으며 건너뛴 개수를 표시합니다.
- 시크릿 탭은 `chrome://extensions`에서 Safekeep의 "시크릿 모드에서 허용"을 켜야 저장됩니다.
- 탭 그룹 이름과 색은 선택 권한(탭 그룹)을 허용해야 저장됩니다. 허용하지 않으면 이름 없는 그룹으로 묶습니다.
- 썸네일, 전역 사용자 지정 단축키는 아직 지원하지 않습니다.

## 문제 해결

기존 Gist가 있는데 세션이 보이지 않으면 두 기기에 같은 동기화 암호를 입력했는지 확인합니다. 암호가 틀리면 복호화 오류를 표시하고 Gist를 덮어쓰지 않습니다.

자동 저장이 동작하지 않으면 설정에서 자동 저장과 간격을 확인합니다. Manifest V3 백그라운드 워커는 `chrome.alarms`를 사용합니다.

토큰 연결에 실패하면 토큰이 유효하고 `gist` 권한이 있는지 확인합니다. 원격 연결이 실패해도 로컬 모드는 계속 사용할 수 있습니다.

## 개발

빌드 과정은 없습니다. 저장소를 압축해제된 확장 프로그램으로 로드합니다. 암호화 자체 검사는 다음 명령으로 실행합니다.

```bash
node tests/crypto-selfcheck.cjs
```

버그는 [GitHub Issues](https://github.com/Blue-B/safekeep/issues)에 등록할 수 있습니다.

## 라이선스

[MIT](LICENSE)

## 변경 내역

### v2.6.0

- 탭 그룹 저장과 복원(선택 권한을 허용하면 이름과 색까지)
- GitHub 동기화에서 긴 URL이 150자에서 잘리던 문제 수정, 큰 동기화 파일도 전체를 불러옴
- 꾸준히 쓰는 사용자에게 한 번만 평가 요청 안내
- 세션 상세 제목과 버튼 배치 수정

### v2.5.0

- URL 전체 복사, 선택 URL 복사 추가(한 줄에 하나씩)
- 시크릿 탭을 표시하고 일반 탭과 나눠 시크릿 창으로 복원

### 미출시, v2.3.0

- 동일한 동기화 암호를 이용한 기기 간 PBKDF2 암호화 추가
- 새 기기에서 기존 Gist 검색 추가
- 동기화 암호 누락과 불일치 상태 표시
- 이전 암호화 Gist 읽기 호환성 유지
- 실제 기능과 권한에 맞게 문서 수정

### v2.2.0

- Gist 쓰기 직렬화와 읽기 실패 시 데이터 보호 수정
- `chrome.alarms` 기반 자동 저장 복구
- 웹페이지가 지정한 탭 제목과 URL 이스케이프 처리

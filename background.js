// GitHub Gist 기반 세션 저장 백그라운드 워커
const AUTO_SAVE_ALARM = 'tabvault-auto-save';
const LEGACY_DEFAULT_KEY = 'tab-saver-default-key';

// Gist는 read-modify-write라 동시 실행되면 서로를 덮어쓴다. 모든 원격 쓰기를 이 체인에 직렬화한다.
let gistWriteQueue = Promise.resolve();
function queueGistWrite(task) {
  const run = gistWriteQueue.then(task, task);
  // 큐 자체는 실패로 끊기면 안 되므로 결과를 흡수한 체인을 유지한다.
  gistWriteQueue = run.then(() => undefined, () => undefined);
  return run;
}

// 암호화/복호화 유틸리티 함수들
async function generateEncryptionKey(baseKey) {
  // SHA-256으로 키 생성
  const encoder = new TextEncoder();
  const data = encoder.encode(baseKey + 'tab-saver-salt');
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray;
}

async function encryptData(data, key) {
  try {
    const encoder = new TextEncoder();
    const jsonString = JSON.stringify(data);
    const dataBuffer = encoder.encode(jsonString);
    
    // 랜덤 IV 생성
    const iv = crypto.getRandomValues(new Uint8Array(12));
    
    // AES-GCM으로 암호화
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(key),
      { name: 'AES-GCM' },
      false,
      ['encrypt']
    );
    
    const encryptedBuffer = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv },
      cryptoKey,
      dataBuffer
    );
    
    // IV와 암호화된 데이터를 Base64로 인코딩
    const encryptedArray = new Uint8Array(encryptedBuffer);
    const combined = new Uint8Array(iv.length + encryptedArray.length);
    combined.set(iv);
    combined.set(encryptedArray, iv.length);
    
    return bytesToBase64(combined);
  } catch (error) {
    console.error('암호화 오류:', error);
    throw error;
  }
}

async function decryptData(encryptedData, key) {
  // Base64 디코딩
  const binary = atob(encryptedData);
  const combined = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    combined[i] = binary.charCodeAt(i);
  }

  // IV 추출 (처음 12바이트)
  const iv = combined.slice(0, 12);
  const encryptedArray = combined.slice(12);

  // AES-GCM으로 복호화
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(key),
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );

  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv },
    cryptoKey,
    encryptedArray
  );

  const jsonString = new TextDecoder().decode(decryptedBuffer);
  return JSON.parse(jsonString);
}

// 대용량에서 String.fromCharCode(...bytes)는 인자 수 한도를 넘겨 RangeError가 난다.
function bytesToBase64(bytes) {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// 저장소 전용 랜덤 키. 토큰을 로테이션해도 기존 데이터를 계속 읽을 수 있게 한다.
async function getOrCreateVaultKey() {
  const result = await chrome.storage.local.get('vaultKey');
  if (result.vaultKey) return result.vaultKey;

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const vaultKey = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
  await chrome.storage.local.set({ vaultKey });
  return vaultKey;
}

// 암호화 키 가져오기 (쓰기 전용)
async function getEncryptionKey() {
  // 사용자가 직접 지정한 키가 있으면 그 의도를 존중한다.
  const result = await chrome.storage.local.get('encryptionKey');
  if (result.encryptionKey) {
    return await generateEncryptionKey(result.encryptionKey);
  }
  return await generateEncryptionKey(await getOrCreateVaultKey());
}

// 복호화 후보 키들 (읽기 전용). 과거 스킴으로 암호화된 Gist도 계속 열리게 한다.
async function getDecryptionKeyCandidates() {
  const store = await chrome.storage.local.get(['encryptionKey', 'vaultKey', 'githubToken']);
  const bases = [];

  if (store.encryptionKey) bases.push(store.encryptionKey);
  if (store.vaultKey) bases.push(store.vaultKey);
  if (store.githubToken) bases.push(store.githubToken);
  bases.push(LEGACY_DEFAULT_KEY);

  return await Promise.all(bases.map(base => generateEncryptionKey(base)));
}

// 후보 키를 순차 시도. 전부 실패하면 던져서 호출부가 '읽기 실패'를 구분할 수 있게 한다.
async function decryptWithCandidates(content) {
  const keys = await getDecryptionKeyCandidates();

  for (const key of keys) {
    try {
      return await decryptData(content, key);
    } catch (error) {
      // 이 키로는 안 열린다. 다음 후보로.
    }
  }

  throw new Error('복호화 실패: 일치하는 키가 없습니다');
}

// 탭 정보 수집 함수
async function collectTabs() {
  try {
    // 모든 창의 모든 탭을 가져오기
    const allTabs = await chrome.tabs.query({});
    const allWindows = await chrome.windows.getAll({ populate: true });
    
    console.log('전체 탭 수:', allTabs.length);
    console.log('전체 창 수:', allWindows.length);
    
    // 최소한의 정보만 수집 (index는 복원 시 탭 순서를 살리는 데 쓴다)
    const tabData = allTabs.map(tab => ({
      title: tab.title,
      url: tab.url,
      windowId: tab.windowId,
      pinned: tab.pinned,
      index: tab.index
    }));

    // 창별로 탭 그룹화 (간단하게)
    const windowGroups = {};
    allWindows.forEach(window => {
      windowGroups[window.id] = {
        windowId: window.id,
        tabs: []
      };
    });

    // 탭을 해당 창에 할당
    tabData.forEach(tab => {
      if (windowGroups[tab.windowId]) {
        windowGroups[tab.windowId].tabs.push(tab);
      }
    });

    return {
      timestamp: new Date().toISOString(),
      tabs: tabData,
      windows: Object.values(windowGroups),
      windowCount: allWindows.length,
      tabCount: allTabs.length
    };
  } catch (error) {
    console.error('탭 수집 중 오류:', error);
    return null;
  }
}

// GitHub Gist API를 사용한 세션 저장
async function saveTabsToGitHubGist(tabData) {
  if (!tabData) return;

  try {
    // GitHub Token 가져오기
    const token = await getGitHubToken();
    
    if (!token) {
      console.log('GitHub Token이 설정되지 않음 - 로컬 저장소로 대체');
      return await saveTabsToLocal(tabData);
    }
    
    // GitHub API로 사용자 정보 가져오기
    const userResponse = await fetch('https://api.github.com/user', {
      headers: {
        'Authorization': `token ${token}`,
        'Accept': 'application/vnd.github.v3+json'
      }
    });
    
    let accountEmail = 'local@tab-saver.com';
    if (userResponse.ok) {
      const user = await userResponse.json();
      accountEmail = user.email || `${user.login}@github.com`;
    }
    
    // 새 세션 생성
    const trimTab = tab => ({
      title: tab.title ? tab.title.substring(0, 80) : '',
      url: tab.url ? tab.url.substring(0, 150) : '',
      windowId: tab.windowId,
      pinned: tab.pinned || false,
      index: tab.index
    });

    const newSession = {
      id: crypto.randomUUID(),
      timestamp: tabData.timestamp,
      tabs: tabData.tabs.map(trimTab),
      windows: tabData.windows.map(window => ({
        windowId: window.windowId,
        tabs: window.tabs.map(trimTab)
      })),
      windowCount: tabData.windowCount,
      tabCount: tabData.tabCount,
      createdAt: new Date().toISOString(),
      accountEmail: accountEmail
    };
    
    // GitHub Gist에 저장
    const success = await saveToGitHubGist(newSession, accountEmail);
    
    if (success) {
      console.log('GitHub Gist에 탭 데이터 저장 완료:', tabData.tabCount, '개 탭 (계정:', accountEmail, ')');
      return newSession;
    } else {
      console.log('GitHub Gist 저장 실패 - 로컬 저장소로 대체');
      return await saveTabsToLocal(tabData);
    }
  } catch (error) {
    console.error('GitHub Gist 저장 오류:', error);
    console.log('로컬 저장소로 대체합니다...');
    return await saveTabsToLocal(tabData);
  }
}

// GitHub Gist에 데이터 저장
function saveToGitHubGist(session, accountEmail) {
  // 읽기-수정-쓰기 전체를 큐에 올려 동시 저장이 서로를 덮어쓰지 않게 한다.
  return queueGistWrite(async () => {
    try {
      // GitHub Personal Access Token 가져오기
      const token = await getGitHubToken();

      if (!token) {
        console.log('GitHub Token이 설정되지 않음');
        return false;
      }

      // 기존 Gist ID 가져오기
      const gistId = await getGistId(accountEmail);

      // 기존 세션 목록 가져오기
      let sessions = [];
      if (gistId) {
        sessions = await loadSessionsFromGist(gistId, token);

        // 기존 내용을 못 읽었다면 절대 덮어쓰지 않는다.
        // 여기서 그냥 진행하면 '읽기 실패'가 '전체 삭제'가 된다.
        if (sessions === null) {
          console.error('기존 Gist를 읽지 못해 저장을 중단합니다 (데이터 보호)');
          return false;
        }
      }

      // 계정별로 필터링
      const accountSessions = sessions.filter(s => s.accountEmail === accountEmail);

      // 새 세션 추가
      accountSessions.unshift(session);

      // 최대 세션 수 유지
      const { maxSessions } = await getSettings();
      if (accountSessions.length > maxSessions) {
        accountSessions.splice(maxSessions);
      }

      // 모든 세션 업데이트
      const allSessions = sessions.filter(s => s.accountEmail !== accountEmail).concat(accountSessions);

      // Gist 업데이트 또는 생성
      const success = await updateOrCreateGist(allSessions, accountEmail, token, gistId);
      console.log(success ? 'GitHub Gist 저장 완료' : 'GitHub Gist 저장 실패');
      return success;
    } catch (error) {
      console.error('GitHub Gist 저장 오류:', error);
      return false;
    }
  });
}

// GitHub Personal Access Token 가져오기
async function getGitHubToken() {
  try {
    const result = await chrome.storage.local.get('githubToken');
    return result.githubToken;
  } catch (error) {
    console.log('GitHub Token 가져오기 실패:', error);
    return null;
  }
}

// Gist ID 가져오기
async function getGistId(accountEmail) {
  try {
    const result = await chrome.storage.local.get('gistIds');
    const gistIds = result.gistIds || {};
    return gistIds[accountEmail];
  } catch (error) {
    console.log('Gist ID 가져오기 실패:', error);
    return null;
  }
}

// Gist에서 세션 불러오기
// 반환값: 세션 배열 = 성공(빈 배열은 '진짜로 비어있음'), null = 읽기 실패
// 호출부는 반드시 둘을 구분해야 한다. 섞으면 읽기 실패가 전체 삭제로 변한다.
async function loadSessionsFromGist(gistId, token) {
  try {
    console.log('Gist에서 세션 불러오기 시작:', gistId);

    const response = await fetch(`https://api.github.com/gists/${gistId}`, {
      headers: {
        'Authorization': `token ${token}`,
        'Accept': 'application/vnd.github.v3+json'
      }
    });

    if (!response.ok) {
      console.error(`Gist 불러오기 실패: ${response.status} ${response.statusText}`);
      return null;
    }

    const gist = await response.json();
    const content = gist.files['tab-sessions.json']?.content;

    if (!content) {
      console.log('Gist 내용이 없음 (빈 상태)');
      return [];
    }

    const isJson = content.trim().startsWith('{') || content.trim().startsWith('[');
    let parsed;

    if (isJson) {
      // 암호화 이전 포맷(평문 JSON) 하위 호환
      try {
        parsed = JSON.parse(content);
      } catch (error) {
        console.error('JSON 파싱 실패:', error.message);
        return null;
      }
    } else {
      // 암호화된 데이터: 후보 키를 순차로 시도
      try {
        parsed = await decryptWithCandidates(content);
      } catch (error) {
        console.error('복호화 실패:', error.message);
        return null;
      }
    }

    if (!Array.isArray(parsed)) {
      console.error('Gist 데이터 형식이 예상과 다름 (배열 아님)');
      return null;
    }

    console.log('Gist에서 세션 불러옴:', parsed.length, '개');
    return parsed;
  } catch (error) {
    console.error('Gist에서 세션 불러오기 오류:', error.message);
    return null;
  }
}

// Gist 업데이트 또는 생성
async function updateOrCreateGist(sessions, accountEmail, token, gistId) {
  try {
    // 데이터 암호화
    const encryptionKey = await getEncryptionKey();
    const encryptedContent = await encryptData(sessions, encryptionKey);
    
    const gistData = {
      description: `Tab Saver Sessions for ${accountEmail} (Encrypted)`,
      public: false,
      files: {
        'tab-sessions.json': {
          content: encryptedContent
        }
      }
    };
    
    let response;
    
    if (gistId) {
      // 기존 Gist 업데이트
      response = await fetch(`https://api.github.com/gists/${gistId}`, {
        method: 'PATCH',
        headers: {
          'Authorization': `token ${token}`,
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(gistData)
      });
    } else {
      // 새 Gist 생성
      response = await fetch('https://api.github.com/gists', {
        method: 'POST',
        headers: {
          'Authorization': `token ${token}`,
          'Accept': 'application/vnd.github.v3+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(gistData)
      });
    }
    
    if (response.ok) {
      const gist = await response.json();
      
      // 새로 생성된 Gist ID 저장
      if (!gistId) {
        const result = await chrome.storage.local.get('gistIds');
        const gistIds = result.gistIds || {};
        gistIds[accountEmail] = gist.id;
        await chrome.storage.local.set({ gistIds: gistIds });
      }
      
      return true;
    } else {
      throw new Error('Gist 업데이트 실패');
    }
  } catch (error) {
    console.error('Gist 업데이트 오류:', error);
    return false;
  }
}

// GitHub Gist에서 세션 불러오기
async function loadSessionsFromGitHubGist() {
  try {
    // GitHub Token 가져오기
    const token = await getGitHubToken();
    
    if (!token) {
      console.log('GitHub Token이 설정되지 않음');
      return {
        sessions: [],
        userInfo: {
          displayName: '로컬 사용자',
          email: '로컬 모드',
          photoURL: null
        }
      };
    }
    
    // GitHub API로 사용자 정보 가져오기
    const userResponse = await fetch('https://api.github.com/user', {
      headers: {
        'Authorization': `token ${token}`,
        'Accept': 'application/vnd.github.v3+json'
      }
    });
    
    let accountEmail = 'local@tab-saver.com';
    if (userResponse.ok) {
      const user = await userResponse.json();
      accountEmail = user.email || `${user.login}@github.com`;
    } else {
      console.log('GitHub 사용자 정보 가져오기 실패');
      return {
        sessions: [],
        userInfo: {
          displayName: 'GitHub Gist 사용자',
          email: '동기화 활성화됨',
          photoURL: null
        }
      };
    }
    
    // Gist ID 가져오기
    const gistId = await getGistId(accountEmail);
    
    if (!gistId) {
      console.log('Gist ID가 없음');
      return {
        sessions: [],
        userInfo: {
          displayName: `GitHub Gist 사용자 (${accountEmail})`,
          email: accountEmail,
          photoURL: null
        }
      };
    }
    
    // Gist에서 세션 불러오기
    const allSessions = await loadSessionsFromGist(gistId, token);

    if (allSessions === null) {
      console.error('Gist 읽기 실패 - 로컬 세션만 표시합니다');
      return {
        sessions: [],
        loadError: true,
        userInfo: {
          displayName: `GitHub Gist 사용자 (${accountEmail})`,
          email: accountEmail,
          photoURL: null
        }
      };
    }

    // 현재 계정의 세션만 필터링
    const accountSessions = allSessions.filter(s => s.accountEmail === accountEmail);
    
    console.log('GitHub Gist에서 세션 불러옴:', accountSessions.length, '개 (계정:', accountEmail, ')');
    
    return {
      sessions: accountSessions,
      userInfo: {
        displayName: `GitHub Gist 사용자 (${accountEmail})`,
        email: accountEmail,
        photoURL: null
      }
    };
  } catch (error) {
    console.error('GitHub Gist 불러오기 오류:', error);
    return {
      sessions: [],
      userInfo: {
        displayName: 'GitHub Gist 사용자',
        email: '동기화 활성화됨',
        photoURL: null
      }
    };
  }
}

// Chrome Sync에 탭 데이터 저장 (GitHub Gist 방식으로 변경)
async function saveTabsToSync(tabData) {
  // GitHub Gist 방식으로 저장
  return await saveTabsToGitHubGist(tabData);
}

// 로컬 저장소에 탭 데이터 저장 (Sync 용량 초과 시)
async function saveTabsToLocal(tabData) {
  if (!tabData) return;

  try {
    // 기존 세션 목록 가져오기
    const result = await chrome.storage.local.get('sessions');
    const sessions = result.sessions || [];
    
    // 새 세션 추가
    const newSession = {
      id: crypto.randomUUID(),
      timestamp: tabData.timestamp,
      tabs: tabData.tabs,
      windows: tabData.windows,
      windowCount: tabData.windowCount,
      tabCount: tabData.tabCount,
      createdAt: new Date().toISOString(),
      isLocal: true, // 로컬 저장소 표시
      accountId: 'local' // 로컬 계정 ID
    };

    // 설정에서 지정한 최대 세션 수 유지
    const { maxSessions } = await getSettings();
    sessions.unshift(newSession);
    if (sessions.length > maxSessions) {
      sessions.splice(maxSessions);
    }
    
    // 로컬에 저장
    await chrome.storage.local.set({ 
      sessions: sessions,
      lastSaved: new Date().toISOString(),
      userInfo: {
        displayName: '로컬 사용자',
        email: '로컬 모드',
        photoURL: null,
        lastUpdated: new Date().toISOString()
      }
    });

    console.log('로컬 저장소에 탭 데이터 저장 완료:', tabData.tabCount, '개 탭');
    return newSession;
  } catch (error) {
    console.error('로컬 저장소 저장 오류:', error);
    return null;
  }
}

// 설정 가져오기
async function getSettings() {
  try {
    const result = await chrome.storage.local.get({
      autoSaveInterval: 5,
      enableAutoSave: false,
      maxSessions: 20
    });
    return result;
  } catch (error) {
    console.error('설정 가져오기 오류, 기본값 사용:', error);
    return {
      autoSaveInterval: 5,
      enableAutoSave: false,
      maxSessions: 20
    };
  }
}

// 자동 저장 예약
// MV3 서비스 워커는 유휴 시 종료되어 setInterval과 전역 변수가 사라진다.
// 워커가 재시작도 살아남는 chrome.alarms로 관리한다.
async function startAutoSave() {
  const settings = await getSettings();
  await chrome.alarms.clear(AUTO_SAVE_ALARM);

  if (!settings.enableAutoSave) {
    console.log('자동 저장이 비활성화되어 있습니다');
    return;
  }

  // chrome.alarms의 최소 주기는 1분이다.
  const periodInMinutes = Math.max(1, Number(settings.autoSaveInterval) || 5);
  chrome.alarms.create(AUTO_SAVE_ALARM, { periodInMinutes });
  console.log(`자동 저장 예약됨: ${periodInMinutes}분 간격`);
}

async function runAutoSave() {
  console.log('자동 저장 실행 중...');
  try {
    const tabData = await collectTabs();
    if (!tabData) {
      console.log('자동 저장: 탭 데이터 수집 실패');
      return;
    }

    const savedSession = await saveTabsToSync(tabData);
    console.log(savedSession
      ? `자동 저장 완료: ${savedSession.tabCount}개 탭 저장됨`
      : '자동 저장 실패');
  } catch (error) {
    console.error('자동 저장 실행 오류:', error);
  }
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === AUTO_SAVE_ALARM) runAutoSave();
});

// 수동 저장 (팝업에서 호출)
async function manualSave() {
  const tabData = await collectTabs();
  if (tabData) {
    const savedSession = await saveTabsToSync(tabData);
    return savedSession;
  }
  return null;
}

// 저장된 세션 목록 가져오기 (GitHub Gist 방식)
async function getSessions() {
  try {
    console.log('=== 세션 목록 가져오기 시작 ===');
    let sessions = [];
    let primarySource = 'local';
    
    // GitHub Gist에서 가져오기 시도 (우선순위)
    try {
      console.log('GitHub Gist에서 세션 가져오기 시도...');
      const githubGistResult = await loadSessionsFromGitHubGist();
      if (githubGistResult && githubGistResult.sessions) {
        sessions = githubGistResult.sessions;
        primarySource = githubGistResult.loadError ? 'local (gist 읽기 실패)' : 'github';
        console.log('GitHub Gist에서 세션 가져옴:', sessions.length, '개');
      }
    } catch (error) {
      console.log('GitHub Gist 접근 불가:', error.message);
    }
    
    // 로컬에서도 가져오기
    try {
      const localResult = await chrome.storage.local.get('sessions');
      if (localResult.sessions && localResult.sessions.length > 0) {
        sessions = sessions.concat(localResult.sessions);
        console.log('로컬에서 세션 가져옴:', localResult.sessions.length, '개');
      } else {
        console.log('로컬 세션이 없거나 유효하지 않음:', localResult.sessions);
      }
    } catch (error) {
      console.log('로컬 저장소 접근 불가:', error.message);
    }
    
    // 중복 제거 및 정렬
    const uniqueSessions = [];
    const seenIds = new Set();
    
    sessions.forEach(session => {
      if (!session.id) {
        console.log('ID가 없는 세션 발견:', session);
        return;
      }
      
      if (!seenIds.has(session.id)) {
        seenIds.add(session.id);
        uniqueSessions.push(session);
      }
    });
    
    // 생성 시간 기준으로 정렬 (최신순)
    uniqueSessions.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    
    console.log(`총 세션 수: ${uniqueSessions.length}개 (소스: ${primarySource})`);
    
    return uniqueSessions;
  } catch (error) {
    console.error('세션 목록 가져오기 오류:', error);
    return [];
  }
}

// 확장이 실제로 열 수 있는 URL만 복원 대상이다.
// chrome://, edge://, about: 등은 tabs.create가 거부한다.
function isRestorableUrl(url) {
  return typeof url === 'string' && /^https?:\/\//.test(url);
}

// 특정 세션의 탭들 복원
// 반환값은 { success, restored, skipped } — 몇 개가 실제로 열렸는지 호출부가 알 수 있어야 한다.
async function restoreSession(sessionId) {
  try {
    const sessions = await getSessions();
    const session = sessions.find(s => s.id === sessionId);

    if (!session) return { success: false, restored: 0, skipped: 0 };

    console.log('세션 복원 시작:', session.tabCount, '개 탭,', session.windowCount, '개 창');

    let restored = 0;
    let skipped = 0;

    // 원래 순서를 살려서 여는다. index가 없는 구버전 세션은 저장된 배열 순서를 그대로 쓴다.
    const ordered = tabs => [...tabs].sort((a, b) => {
      if (typeof a.index !== 'number' || typeof b.index !== 'number') return 0;
      return a.index - b.index;
    });

    if (session.windows && session.windows.length > 0) {
      for (const windowGroup of session.windows) {
        const windowTabs = ordered(windowGroup.tabs || []);
        const restorable = windowTabs.filter(tab => isRestorableUrl(tab.url));
        skipped += windowTabs.length - restorable.length;

        if (restorable.length === 0) continue;

        // 첫 탭으로 창을 열고 나머지를 붙인다.
        const newWindow = await chrome.windows.create({
          url: restorable[0].url,
          focused: false
        });
        restored++;

        if (restorable[0].pinned && newWindow.tabs?.[0]) {
          await chrome.tabs.update(newWindow.tabs[0].id, { pinned: true });
        }

        for (let i = 1; i < restorable.length; i++) {
          const tab = restorable[i];
          await chrome.tabs.create({
            windowId: newWindow.id,
            url: tab.url,
            pinned: tab.pinned,
            index: i
          });
          restored++;
        }
      }
    } else {
      // 기존 방식 (하위 호환성)
      for (const tab of ordered(session.tabs || [])) {
        if (!isRestorableUrl(tab.url)) {
          skipped++;
          continue;
        }
        await chrome.tabs.create({ url: tab.url, pinned: tab.pinned });
        restored++;
      }
    }

    console.log(`세션 복원 완료: ${restored}개 복원, ${skipped}개 건너뜀`);
    return { success: true, restored, skipped };
  } catch (error) {
    console.error('세션 복원 오류:', error);
    return { success: false, restored: 0, skipped: 0 };
  }
}

// 세션 삭제
async function deleteSession(sessionId) {
  try {
    console.log('세션 삭제 시작:', sessionId);
    let deleted = false;
    
    // GitHub Gist에서 삭제 시도
    try {
      const token = await getGitHubToken();
      if (token) {
        const userResponse = await fetch('https://api.github.com/user', {
          headers: {
            'Authorization': `token ${token}`,
            'Accept': 'application/vnd.github.v3+json'
          }
        });
        
        if (userResponse.ok) {
          const user = await userResponse.json();
          const accountEmail = user.email || `${user.login}@github.com`;
          const gistId = await getGistId(accountEmail);
          
          if (gistId) {
            // 읽기-수정-쓰기를 저장과 같은 큐에서 직렬 처리
            deleted = await queueGistWrite(async () => {
              const allSessions = await loadSessionsFromGist(gistId, token);

              // 목록을 못 읽었으면 쓰지 않는다. 그대로 쓰면 전체가 날아간다.
              if (allSessions === null) {
                console.error('Gist 읽기 실패 - 삭제를 중단합니다 (데이터 보호)');
                return false;
              }

              const updatedSessions = allSessions.filter(s => s.id !== sessionId);

              // 지울 게 없으면 불필요한 쓰기를 생략
              if (updatedSessions.length === allSessions.length) return false;

              const success = await updateOrCreateGist(updatedSessions, accountEmail, token, gistId);
              if (success) console.log('GitHub Gist에서 세션 삭제됨');
              return success;
            });
          }
        }
      }
    } catch (error) {
      console.log('GitHub Gist 삭제 실패:', error.message);
    }
    
    // 로컬에서도 삭제 시도
    try {
      const localResult = await chrome.storage.local.get('sessions');
      const localSessions = localResult.sessions || [];
      const updatedLocalSessions = localSessions.filter(s => s.id !== sessionId);
      if (updatedLocalSessions.length !== localSessions.length) {
        await chrome.storage.local.set({ sessions: updatedLocalSessions });
        deleted = true;
        console.log('로컬에서 세션 삭제됨');
      }
    } catch (error) {
      console.error('로컬 삭제 오류:', error);
    }
    
    console.log('세션 삭제 완료:', deleted ? '성공' : '실패');
    return deleted;
  } catch (error) {
    console.error('세션 삭제 오류:', error);
    return false;
  }
}

// 여러 세션 삭제
async function deleteMultipleSessions(sessionIds) {
  try {
    console.log('여러 세션 삭제 시작:', sessionIds.length, '개');
    let deletedCount = 0;
    
    for (const sessionId of sessionIds) {
      const deleted = await deleteSession(sessionId);
      if (deleted) {
        deletedCount++;
      }
    }
    
    console.log('여러 세션 삭제 완료:', deletedCount, '개 삭제됨');
    return deletedCount;
  } catch (error) {
    console.error('여러 세션 삭제 오류:', error);
    return 0;
  }
}

// 메시지 리스너
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  console.log('메시지 수신:', request.action);
  
  switch (request.action) {
    case 'manualSave':
      manualSave().then(result => {
        console.log('수동 저장 결과:', result);
        sendResponse(result);
      }).catch(error => {
        console.error('수동 저장 오류:', error);
        sendResponse(null);
      });
      return true;
      
    case 'getSessions':
      getSessions().then(sessions => {
        console.log('세션 목록:', sessions.length, '개');
        sendResponse(sessions);
      }).catch(error => {
        console.error('세션 목록 가져오기 오류:', error);
        sendResponse([]);
      });
      return true;
      
    case 'restoreSession':
      restoreSession(request.sessionId).then(success => {
        console.log('세션 복원 결과:', success);
        sendResponse(success);
      }).catch(error => {
        console.error('세션 복원 오류:', error);
        sendResponse(false);
      });
      return true;
      
    case 'deleteSession':
      deleteSession(request.sessionId).then(success => {
        console.log('세션 삭제 결과:', success);
        sendResponse(success);
      }).catch(error => {
        console.error('세션 삭제 오류:', error);
        sendResponse(false);
      });
      return true;
      
    case 'deleteMultipleSessions':
      deleteMultipleSessions(request.sessionIds).then(count => {
        console.log('여러 세션 삭제 결과:', count, '개 삭제됨');
        sendResponse(count);
      }).catch(error => {
        console.error('여러 세션 삭제 오류:', error);
        sendResponse(0);
      });
      return true;
      
    case 'settingsChanged':
      // 설정 변경 시 자동 저장 재시작
      console.log('설정 변경 감지 - 자동 저장 재시작');
      startAutoSave();
      sendResponse({ success: true });
      break;
      
    default:
      console.warn('알 수 없는 메시지 액션:', request.action);
      sendResponse(null);
  }
});

// 확장프로그램 설치/업데이트 시 초기화
chrome.runtime.onInstalled.addListener(() => {
  console.log('Tab Saver 확장프로그램이 설치되었습니다');
  startAutoSave();
});

// 브라우저 시작 시 자동 저장 시작
chrome.runtime.onStartup.addListener(() => {
  console.log('브라우저 시작 - 자동 저장 시작');
  startAutoSave();
});


// DOM 요소들 - 안전한 선언
let autoSaveInterval, enableAutoSave, maxSessions;
let exportDataBtn, importDataBtn, clearAllDataBtn;
let saveSettingsBtn, resetSettingsBtn, accountInfo;
let notification, notificationText;
let languageSelector;

// DOM 요소 초기화 함수
function initializeDOMElements() {
    autoSaveInterval = document.getElementById('autoSaveInterval');
    enableAutoSave = document.getElementById('enableAutoSave');
    maxSessions = document.getElementById('maxSessions');
    exportDataBtn = document.getElementById('exportData');
    importDataBtn = document.getElementById('importData');
    clearAllDataBtn = document.getElementById('clearAllData');
    saveSettingsBtn = document.getElementById('saveSettings');
    resetSettingsBtn = document.getElementById('resetSettings');
    accountInfo = document.getElementById('accountInfo');
    notification = document.getElementById('notification');
    notificationText = document.getElementById('notificationText');
    languageSelector = document.getElementById('languageSelector');
}

// 외부에서 온 값을 innerHTML에 넣기 전 이스케이프한다.
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[ch]);
}

// 기본 설정값
const defaultSettings = {
    autoSaveInterval: 5,
    enableAutoSave: false,
    maxSessions: 20
};

// 페이지 로드 시 초기화
document.addEventListener('DOMContentLoaded', async () => {
    initializeDOMElements(); // DOM 요소 초기화
    await loadSettings();
    await loadAccountInfo();
    setupEventListeners();

    // GitHub Token 입력란에 포커스
    const tokenInput = document.getElementById('githubToken');
    if (tokenInput) {
        tokenInput.focus();
    }
});

// i18n은 비동기로 초기화된다. 메시지가 들어오기 전에 선택기를 만들면
// 라벨이 raw 키로 나오고 저장된 언어가 선택되지 않는다 (popup.js와 같은 패턴).
window.addEventListener('i18nReady', async () => {
    await initializeLanguageSelector();
    await loadAccountInfo();
});

// 언어 선택기 초기화
async function initializeLanguageSelector() {
    try {
        if (languageSelector && typeof i18n !== 'undefined') {
            // i18nReady가 다시 불려도 선택기가 중복되지 않게 비우고 그린다.
            languageSelector.innerHTML = '';
            const selector = i18n.createLanguageSelector();
            languageSelector.appendChild(selector);
        }
    } catch (error) {
        console.error('언어 선택기 초기화 오류:', error);
    }
}

// 설정 로드
async function loadSettings() {
    try {
        // GitHub Token 로드
        const result = await chrome.storage.local.get(['githubToken', 'autoSaveInterval', 'enableAutoSave', 'encryptionKey', 'maxSessions']);
        
        // 안전한 DOM 요소 찾기 함수
        function safeSetValue(id, value, type = 'value') {
            const element = document.getElementById(id);
            if (element) {
                if (type === 'checked') {
                    element.checked = value;
                } else {
                    element.value = value;
                }
            }
        }
        
        if (result.githubToken) {
            safeSetValue('githubToken', result.githubToken);
        }
        
        if (result.autoSaveInterval) {
            safeSetValue('autoSaveInterval', result.autoSaveInterval);
        } else {
            // 기본값 설정
            safeSetValue('autoSaveInterval', 5);
        }
        
        // 자동 저장 설정 - 명시적으로 true인 경우만 활성화, 기본값은 false
        if (result.enableAutoSave !== undefined) {
            safeSetValue('enableAutoSave', result.enableAutoSave, 'checked');
        } else {
            // 설정이 없는 경우 기본적으로 false로 설정
            safeSetValue('enableAutoSave', false, 'checked');
        }
        
        safeSetValue('maxSessions', result.maxSessions || defaultSettings.maxSessions);

        if (result.encryptionKey) {
            safeSetValue('encryptionKey', result.encryptionKey);
        }
        
    } catch (error) {
        console.error('설정 로드 오류:', error);
    }
}

// 설정 저장
async function saveSettings() {
    // 안전한 DOM 요소 찾기 함수
    function safeGetValue(id, type = 'value') {
        const element = document.getElementById(id);
        if (!element) {
            console.warn(`Element with id '${id}' not found`);
            return type === 'checked' ? false : '';
        }
        return type === 'checked' ? element.checked : element.value;
    }
    
    const autoSaveInterval = parseInt(safeGetValue('autoSaveInterval'));
    const enableAutoSave = safeGetValue('enableAutoSave', 'checked');
    const maxSessions = parseInt(safeGetValue('maxSessions')) || defaultSettings.maxSessions;
    
    if (!Number.isFinite(autoSaveInterval) || autoSaveInterval < 1 || autoSaveInterval > 60) {
        showStatusInElement('saveSettingsStatus', i18n.getMessage('invalidAutoSaveInterval'), 'error');
        return;
    }
    
    // 저장 버튼 비활성화 및 텍스트 변경
    const saveSettingsBtn = document.getElementById('saveSettings');
    if (saveSettingsBtn) {
        const originalText = saveSettingsBtn.textContent;
        const originalBackground = saveSettingsBtn.style.backgroundColor;
        
        saveSettingsBtn.disabled = true;
        saveSettingsBtn.textContent = i18n.getMessage('saving');
        saveSettingsBtn.style.backgroundColor = '#6c757d';
        saveSettingsBtn.style.cursor = 'not-allowed';
        
        try {
            // Chrome Storage Local에 저장
            await chrome.storage.local.set({
                autoSaveInterval: autoSaveInterval,
                enableAutoSave: enableAutoSave,
                maxSessions: maxSessions
            });
            
            // Background script에 설정 변경 알림
            try {
                chrome.runtime.sendMessage({ action: 'settingsChanged' });
            } catch (error) {
                console.log('Background script 알림 실패:', error);
            }
            
            // 성공 메시지 표시
            showStatusInElement('saveSettingsStatus', i18n.getMessage('settingsSaved'), 'success');
            
            // 설정 저장 후 자동 저장 상태 알림
            setTimeout(() => {
                if (enableAutoSave) {
                    showStatusInElement('saveSettingsStatus', i18n.getMessage('autoSaveEnabledMessage', [autoSaveInterval.toString()]), 'success');
                } else {
                    showStatusInElement('saveSettingsStatus', i18n.getMessage('autoSaveDisabledMessage'), 'success');
                }
            }, 1000);
            
        } catch (error) {
            console.error('설정 저장 오류:', error);
            showStatusInElement('saveSettingsStatus', i18n.getMessage('settingsSaveError'), 'error');
        } finally {
            // 버튼 상태 복원
            saveSettingsBtn.disabled = false;
            saveSettingsBtn.textContent = originalText;
            saveSettingsBtn.style.backgroundColor = originalBackground;
            saveSettingsBtn.style.cursor = 'pointer';
        }
    }
}

// 설정 초기화
// 설정은 전부 storage.local에 있다. sync.clear()는 설정을 지우지 못하고
// 구버전이 sync에 남긴 세션 데이터만 날렸다.
async function resetSettings() {
    if (!confirm(i18n.getMessage('confirmResetSettings'))) return;

    try {
        // 사용자 데이터(세션·토큰·키)는 건드리지 않고 설정 키만 되돌린다.
        await chrome.storage.local.set({
            autoSaveInterval: defaultSettings.autoSaveInterval,
            enableAutoSave: defaultSettings.enableAutoSave,
            maxSessions: defaultSettings.maxSessions
        });

        // 자동 저장 알람을 바뀜 설정으로 다시 잡는다.
        chrome.runtime.sendMessage({ action: 'settingsChanged' });

        await loadSettings();
        showNotification(i18n.getMessage('settingsReset'), 'success');
    } catch (error) {
        console.error('설정 초기화 오류:', error);
        showNotification(i18n.getMessage('settingsResetError'), 'error');
    }
}

// GitHub Gist 상태 로드
async function loadAccountInfo() {
    try {
        const githubStatus = document.getElementById('githubStatus');
        const token = await chrome.storage.local.get(['githubToken', 'encryptionKey']);
        
        if (token.githubToken) {
            // GitHub API로 사용자 정보 가져오기
            const response = await fetch('https://api.github.com/user', {
                headers: {
                    'Authorization': `token ${token.githubToken}`,
                    'Accept': 'application/vnd.github.v3+json'
                }
            });
            
            if (response.ok) {
                const user = await response.json();
                const encryptionStatus = token.encryptionKey
                    ? i18n.getMessage('customKey')
                    : i18n.getMessage('deviceKey');
                const avatarUrl = /^https:\/\//.test(user.avatar_url || '') ? user.avatar_url : '';
                
                githubStatus.innerHTML = `
                    <div style="display: flex; align-items: center; justify-content: center; gap: 15px; margin-bottom: 15px;">
                        <img src="${escapeHtml(avatarUrl)}" 
                         alt="" style="width: 40px; height: 40px; border-radius: 50%; border: 2px solid #667eea;">
                        <div style="text-align: left;">
                            <p style="font-weight: 600; margin: 0; color: #333;">${escapeHtml(user.name || user.login)}</p>
                            <p style="font-size: 12px; margin: 0; color: #666;">${escapeHtml(user.email || `${user.login}@github.com`)}</p>
                            <p style="font-size: 11px; margin: 0; color: #28a745;">${escapeHtml(i18n.getMessage('githubGistConnected'))}</p>
                            <p style="font-size: 11px; margin: 0; color: #007bff;">${escapeHtml(i18n.getMessage('encryptionLabel'))}: ${escapeHtml(encryptionStatus)}</p>
                        </div>
                    </div>
                    <div style="text-align: center; margin-bottom: 15px;">
                        <p style="font-size: 12px; color: #666; margin: 0;">${escapeHtml(i18n.getMessage('gistAutoSaveActive'))}</p>
                    </div>
                    <button id="disconnectBtn" class="btn btn-secondary">${escapeHtml(i18n.getMessage('disconnect'))}</button>
                `;
                
                // 연결 해제 버튼 이벤트 리스너 추가
                document.getElementById('disconnectBtn').addEventListener('click', handleDisconnect);
            } else {
                githubStatus.innerHTML = `
                    <p style="color: #dc3545;">${escapeHtml(i18n.getMessage('githubTokenInvalid'))}</p>
                    <p style="font-size: 12px; color: #666;">${escapeHtml(i18n.getMessage('createNewToken'))}</p>
                    <button id="disconnectBtn" class="btn btn-secondary">${escapeHtml(i18n.getMessage('disconnect'))}</button>
                `;
                document.getElementById('disconnectBtn').addEventListener('click', handleDisconnect);
            }
        } else {
            githubStatus.innerHTML = `
                <p>GitHub Gist 연결이 필요합니다</p>
                <p style="font-size: 12px; color: #666;">아래에서 Personal Access Token을 설정하세요</p>
                <div style="background: #f8f9fa; padding: 10px; border-radius: 6px; margin: 10px 0;">
                    <p style="font-size: 11px; margin: 0; color: #666;">
                        <strong>Token 없이도 사용 가능:</strong> 로컬 모드로 탭 저장/복원 가능
                    </p>
                    <p style="font-size: 11px; margin: 5px 0 0 0; color: #007bff;">
                        <strong>암호화:</strong> GitHub Gist 사용 시 자동으로 AES 암호화 적용
                    </p>
                </div>
            `;
        }
    } catch (error) {
        console.error('GitHub 상태 로드 오류:', error);
        document.getElementById('githubStatus').innerHTML = `
            <p style="color: #dc3545;">GitHub 상태 확인 중 오류가 발생했습니다</p>
            <p style="font-size: 12px; color: #666;">인터넷 연결을 확인해주세요</p>
        `;
    }
}

// 연결 해제 처리
async function handleDisconnect() {
    try {
        await chrome.storage.local.remove('githubToken');
        await chrome.storage.local.remove('gistIds');
        
        // 연결 해제 후 즉시 상태 새로고침
        await loadAccountInfo();
        
        showNotification(i18n.getMessage('githubDisconnected'), 'success');
    } catch (error) {
        console.error('연결 해제 오류:', error);
        showNotification(i18n.getMessage('githubDisconnectError'), 'error');
    }
}

// 백업에 담기는 키. 토큰·암호화 키는 평문 파일로 나가면 계정 탈취 + 복호화가 동시에 뚫리므로 제외한다.
const EXPORTABLE_KEYS = ['sessions', 'gistIds', 'autoSaveInterval', 'enableAutoSave', 'maxSessions', 'lastSaved'];
const SENSITIVE_KEYS = ['githubToken', 'encryptionKey', 'vaultKey'];

// 데이터 내보내기
async function exportData() {
    try {
        const data = await chrome.storage.local.get(EXPORTABLE_KEYS);
        const payload = {
            __tabvault_backup__: 1,
            exportedAt: new Date().toISOString(),
            data
        };
        const dataBlob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });

        const url = URL.createObjectURL(dataBlob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `tabvault-backup-${new Date().toISOString().split('T')[0]}.json`;
        link.click();

        URL.revokeObjectURL(url);
        showStatusInElement('dataManagementStatus', i18n.getMessage('dataExported'), 'success');
    } catch (error) {
        console.error('데이터 내보내기 오류:', error);
        showStatusInElement('dataManagementStatus', i18n.getMessage('dataExportError'), 'error');
    }
}

// 데이터 가져오기
async function importData() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';

    input.onchange = async (event) => {
        const file = event.target.files[0];
        if (!file) return;

        try {
            const text = await file.text();
            const parsed = JSON.parse(text);

            // 구버전 백업(전체 storage 덤프)과 새 포맷 모두 받아준다.
            const incoming = parsed && parsed.__tabvault_backup__ ? parsed.data : parsed;

            if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
                showStatusInElement('dataManagementStatus', i18n.getMessage('invalidFileFormat'), 'error');
                return;
            }

            // 알려진 키만, 그중에서도 민감 키는 버리고 받는다.
            const safe = {};
            for (const key of EXPORTABLE_KEYS) {
                if (key in incoming && !SENSITIVE_KEYS.includes(key)) safe[key] = incoming[key];
            }

            if (Object.keys(safe).length === 0) {
                showStatusInElement('dataManagementStatus', i18n.getMessage('invalidFileFormat'), 'error');
                return;
            }

            if (safe.sessions !== undefined && !Array.isArray(safe.sessions)) {
                showStatusInElement('dataManagementStatus', i18n.getMessage('invalidFileFormat'), 'error');
                return;
            }

            if (!confirm(i18n.getMessage('confirmImport'))) return;

            // 쓰기 전 스냅샷을 떠두고, 실패하면 되돌린다.
            const snapshot = await chrome.storage.local.get(EXPORTABLE_KEYS);
            try {
                await chrome.storage.local.set(safe);
            } catch (writeError) {
                await chrome.storage.local.set(snapshot);
                throw writeError;
            }

            chrome.runtime.sendMessage({ action: 'settingsChanged' });
            await loadSettings();
            showStatusInElement('dataManagementStatus', i18n.getMessage('dataImported'), 'success');
        } catch (error) {
            console.error('데이터 가져오기 오류:', error);
            showStatusInElement('dataManagementStatus', i18n.getMessage('invalidFileFormat'), 'error');
        }
    };

    input.click();
}

// 모든 데이터 삭제
async function clearAllData() {
    if (!confirm(i18n.getMessage('confirmClearAllData'))) return;

    try {
        await chrome.storage.local.clear();
        await chrome.storage.sync.clear();
        chrome.runtime.sendMessage({ action: 'settingsChanged' });

        await loadSettings();
        await loadAccountInfo();
        showStatusInElement('dataManagementStatus', i18n.getMessage('allDataDeleted'), 'success');
    } catch (error) {
        console.error('데이터 삭제 오류:', error);
        showStatusInElement('dataManagementStatus', i18n.getMessage('dataDeleteError'), 'error');
    }
}

// 알림 메시지 표시
function showNotification(message, type = 'success') {
    if (notificationText) {
        notificationText.textContent = message;
    }
    if (notification) {
        notification.className = `notification ${type}`;
        notification.style.display = 'block';
        
        setTimeout(() => {
            notification.style.display = 'none';
        }, 3000);
    }
}

// 이벤트 리스너 설정
function setupEventListeners() {
    // 안전한 DOM 요소 찾기 함수
    function safeGetElement(id) {
        const element = document.getElementById(id);
        if (!element) {
            console.warn(`Element with id '${id}' not found`);
            return null;
        }
        return element;
    }

    // GitHub Token 저장
    const saveTokenBtn = safeGetElement('saveToken');
    if (saveTokenBtn) {
        saveTokenBtn.addEventListener('click', saveGitHubToken);
    }
    
    // GitHub Token 테스트
    const testTokenBtn = safeGetElement('testToken');
    if (testTokenBtn) {
        testTokenBtn.addEventListener('click', testGitHubToken);
    }
    
    // 암호화 키 저장/재설정
    const saveEncryptionKeyBtn = safeGetElement('saveEncryptionKey');
    if (saveEncryptionKeyBtn) {
        saveEncryptionKeyBtn.addEventListener('click', saveEncryptionKey);
    }
    
    const resetEncryptionKeyBtn = safeGetElement('resetEncryptionKey');
    if (resetEncryptionKeyBtn) {
        resetEncryptionKeyBtn.addEventListener('click', resetEncryptionKey);
    }
    
    // 일반 설정 저장
    const saveSettingsBtn = safeGetElement('saveSettings');
    if (saveSettingsBtn) {
        saveSettingsBtn.addEventListener('click', saveSettings);
    }
    
    if (resetSettingsBtn) {
        resetSettingsBtn.addEventListener('click', resetSettings);
    }
    
    if (exportDataBtn) {
        exportDataBtn.addEventListener('click', exportData);
    }
    
    if (importDataBtn) {
        importDataBtn.addEventListener('click', importData);
    }
    
    if (clearAllDataBtn) {
        clearAllDataBtn.addEventListener('click', clearAllData);
    }
    
}

// GitHub Token 저장
async function saveGitHubToken() {
    const token = document.getElementById('githubToken').value.trim();
    
    if (!token) {
        showStatusInElement('githubTokenStatus', i18n.getMessage('enterGitHubToken'), 'error');
        return;
    }
    
    // classic(ghp_/gho_/ghu_/ghs_)과 fine-grained(github_pat_) 토큰을 모두 허용한다.
    if (!/^(ghp_|gho_|ghu_|ghs_|github_pat_)/.test(token)) {
        showStatusInElement('githubTokenStatus', i18n.getMessage('invalidGitHubTokenFormat'), 'error');
        return;
    }
    
    try {
        await chrome.storage.local.set({ githubToken: token });
        showStatusInElement('githubTokenStatus', i18n.getMessage('githubTokenSaved'), 'success');
        
        // 토큰 저장 후 GitHub 상태 새로고침
        setTimeout(async () => {
            await loadAccountInfo();
        }, 500);
        
    } catch (error) {
        console.error('Token 저장 오류:', error);
        showStatusInElement('githubTokenStatus', i18n.getMessage('githubTokenSaveError'), 'error');
    }
}

// GitHub Token 테스트
async function testGitHubToken() {
    const token = document.getElementById('githubToken').value.trim();
    
    if (!token) {
        showStatusInElement('githubTokenStatus', i18n.getMessage('enterGitHubToken'), 'error');
        return;
    }
    
    showStatusInElement('githubTokenStatus', i18n.getMessage('testingGitHubConnection'), 'warning');
    
    try {
        // GitHub API로 사용자 정보 가져오기
        const response = await fetch('https://api.github.com/user', {
            headers: {
                'Authorization': `token ${token}`,
                'Accept': 'application/vnd.github.v3+json'
            }
        });
        
        if (response.ok) {
            const user = await response.json();
            const userName = user.name || i18n.getMessage('noName');
            showStatusInElement('githubTokenStatus', i18n.getMessage('githubConnectionSuccess', [user.login, userName]), 'success');
            
            // 연결 성공 시 토큰 저장 및 상태 새로고침
            await chrome.storage.local.set({ githubToken: token });
            setTimeout(async () => {
                await loadAccountInfo();
            }, 500);
            
        } else if (response.status === 401) {
            showStatusInElement('githubTokenStatus', i18n.getMessage('githubTokenInvalid'), 'error');
        } else {
            showStatusInElement('githubTokenStatus', i18n.getMessage('githubConnectionFailed', [response.status.toString(), response.statusText]), 'error');
        }
    } catch (error) {
        console.error('GitHub 연결 테스트 오류:', error);
        showStatusInElement('githubTokenStatus', i18n.getMessage('githubConnectionTestError'), 'error');
    }
}

// 암호화 키 저장
async function saveEncryptionKey() {
    const encryptionKey = document.getElementById('encryptionKey').value.trim();
    
    if (!encryptionKey) {
        showStatusInElement('encryptionKeyStatus', i18n.getMessage('enterEncryptionKey'), 'error');
        return;
    }
    
    if (encryptionKey.length < 8) {
        showStatusInElement('encryptionKeyStatus', i18n.getMessage('encryptionKeyTooShort'), 'error');
        return;
    }
    
    try {
        await chrome.storage.local.set({ encryptionKey: encryptionKey });
        showStatusInElement('encryptionKeyStatus', i18n.getMessage('encryptionKeySaved'), 'success');
        
        // 암호화 키 저장 후 GitHub 상태 새로고침
        setTimeout(async () => {
            await loadAccountInfo();
        }, 500);
        
    } catch (error) {
        console.error('암호화 키 저장 오류:', error);
        showStatusInElement('encryptionKeyStatus', i18n.getMessage('encryptionKeySaveError'), 'error');
    }
}

// 암호화 키 재설정
async function resetEncryptionKey() {
    if (!confirm(i18n.getMessage('confirmResetEncryptionKey'))) {
        return;
    }
    
    try {
        await chrome.storage.local.remove('encryptionKey');
        document.getElementById('encryptionKey').value = '';
        
        showStatusInElement('encryptionKeyStatus', i18n.getMessage('encryptionKeyReset'), 'success');
        
        // 재설정 후 GitHub 상태 새로고침
        setTimeout(async () => {
            await loadAccountInfo();
        }, 500);
        
    } catch (error) {
        console.error('암호화 키 재설정 오류:', error);
        showStatusInElement('encryptionKeyStatus', i18n.getMessage('encryptionKeyResetError'), 'error');
    }
}

// 상태 메시지 표시 (요소에 표시)
function showStatusInElement(elementId, message, type) {
    const statusElement = document.getElementById(elementId);
    if (!statusElement) {
        console.error(`Element with id '${elementId}' not found`);
        return;
    }
    
    // 기존 클래스 제거
    statusElement.className = 'status';
    
    // 메시지 설정
    statusElement.textContent = message;
    
    // 타입에 따른 클래스 추가
    if (type) {
        statusElement.classList.add(type);
    }
    
    // 표시
    statusElement.style.display = 'block';
    
    // 5초 후 자동 숨김
    setTimeout(() => {
        statusElement.style.display = 'none';
    }, 5000);
} 
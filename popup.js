// 팝업 DOM 요소들
const saveNowBtn = document.getElementById('saveNowBtn');
const loadingSpinner = document.getElementById('loadingSpinner');
const notification = document.getElementById('notification');
const notificationText = document.getElementById('notificationText');

// 언어 선택기 요소
const languageSelector = document.getElementById('languageSelector');

// 세션 상세 보기 요소들
const sessionsList = document.getElementById('sessionsList');
const windowTabsList = document.getElementById('windowTabsList');
const filterInput = document.getElementById('filterInput');

// 여러 세션 선택 관련 요소들
const selectAllBtn = document.getElementById('selectAllBtn');
const deleteSelectedBtn = document.getElementById('deleteSelectedBtn');
const deleteAllBtn = document.getElementById('deleteAllBtn');

// 상태 정보 요소들
const currentTabCount = document.getElementById('currentTabCount');
const currentWindowCount = document.getElementById('currentWindowCount');
const lastSaved = document.getElementById('lastSaved');

let currentSession = null;

// 탭 제목·URL은 웹페이지가 정하는 값이라 그대로 innerHTML에 넣으면 마크업이 주입된다.
function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[ch]);
}

function replaceSafeHtml(element, html) {
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    element.replaceChildren(...parsed.body.childNodes);
}

// 일반 함수에서 this는 전역 객체라 this.currentLocale은 항상 undefined였다.
function formatDateTime(date) {
    return date.toLocaleString(i18n.currentLocale.replace('_', '-'));
}

// 여러 세션 선택 관련 상태
let selectedSessions = new Set();
let allSessions = [];

// 페이지 로드 시 초기화
document.addEventListener('DOMContentLoaded', async () => {
    try {
        // i18n 객체가 준비될 때까지 대기
        let retryCount = 0;
        while (typeof i18n === 'undefined' && retryCount < 10) {
            await new Promise(resolve => setTimeout(resolve, 100));
            retryCount++;
        }
        
        if (typeof i18n === 'undefined') {
            console.error('i18n 객체를 찾을 수 없습니다');
            return;
        }
        
        // i18n 객체가 완전히 초기화될 때까지 추가 대기
        await new Promise(resolve => setTimeout(resolve, 200));
        
        await initializePopup();
        
    } catch (error) {
        console.error('팝업 초기화 중 오류:', error);
    }
});

// i18n 초기화 완료 이벤트 리스너
window.addEventListener('i18nReady', async () => {
    try {
        // 이미 초기화되었는지 확인
        if (document.getElementById('statusText')?.textContent === i18n.getMessage('checking')) {
            await initializePopup();
        }
    } catch (error) {
        console.error('i18nReady 이벤트 처리 오류:', error);
    }
});

// 언어 변경 이벤트 리스너
window.addEventListener('languageChanged', async () => {
    try {
        // 언어 변경 후 상태 다시 업데이트
        await updateSimpleStatus();
        await loadCurrentTabInfo();
        await loadSavedSessions();
    } catch (error) {
        console.error('언어 변경 후 상태 업데이트 오류:', error);
    }
});

// 팝업 초기화
async function initializePopup() {
    try {
        // i18n 객체가 준비되지 않은 경우 재시도
        if (typeof i18n === 'undefined') {
            console.log('i18n 객체가 준비되지 않음, 100ms 후 재시도');
            setTimeout(initializePopup, 100);
            return;
        }
        
        // 언어 선택기 초기화
        await initializeLanguageSelector();
        
        // 간단한 상태 확인
        await updateSimpleStatus();
        
        // 현재 탭 정보 로드
        await loadCurrentTabInfo();
        
        // 저장된 세션 로드
        await loadSavedSessions();
        
        // 자동 저장 상태 확인
        await checkAutoSaveStatus();

        await showPromptBanners();
        
    } catch (error) {
        console.error('팝업 초기화 오류:', error);
        showNotification(i18n.getMessage('initializationError'), 'error');
        
        // 오류 발생 시에도 기본 상태는 표시
        try {
            await updateSimpleStatus();
        } catch (fallbackError) {
            console.error('폴백 상태 업데이트 오류:', fallbackError);
        }
    }
}

// 팝업 위쪽 안내 배너. 한 번에 하나만, 닫거나 누르면 다시 띄우지 않는다.
const REVIEW_MIN_SAVES = 10;
const REVIEW_MIN_DAYS = 3;
async function showPromptBanners() {
    const state = await chrome.storage.local.get(['saveCount', 'firstUseAt', 'reviewPromptDone', 'groupPromptDone']);

    // 탭 그룹을 쓰는 사람에게만 그룹 이름/색 저장 권한을 물는다.
    if (!state.groupPromptDone) {
        const tabs = await chrome.tabs.query({});
        const granted = await chrome.permissions.contains({ permissions: ['tabGroups'] });
        if (!granted && tabs.some(tab => tab.groupId >= 0)) {
            document.getElementById('groupBanner').style.display = 'block';
            return;
        }
    }

    const days = (Date.now() - (state.firstUseAt || Date.now())) / 86400000;
    if (!state.reviewPromptDone && (state.saveCount || 0) >= REVIEW_MIN_SAVES && days >= REVIEW_MIN_DAYS) {
        document.getElementById('reviewBanner').style.display = 'block';
    }
}

function closeBanner(id, doneKey) {
    document.getElementById(id).style.display = 'none';
    chrome.storage.local.set({ [doneKey]: true });
}

// 언어 선택기 초기화
async function initializeLanguageSelector() {
    try {
        if (languageSelector && typeof i18n !== 'undefined') {
            const selector = i18n.createLanguageSelector();
            languageSelector.replaceChildren(selector);
        }
    } catch (error) {
        console.error('언어 선택기 초기화 오류:', error);
    }
}

// 자동 저장 상태 확인
async function checkAutoSaveStatus() {
    try {
        const settings = await chrome.storage.local.get(['enableAutoSave', 'autoSaveInterval']);
        // 기본값을 false로 설정 (사용자가 명시적으로 활성화해야 함)
        const isEnabled = settings.enableAutoSave === true; // 명시적으로 true인 경우만 활성화
        const interval = settings.autoSaveInterval || 5;
        
        if (isEnabled) {
            showNotification(i18n.getMessage('autoSaveEnabled', [interval.toString()]), 'success');
        } else {
            // 자동 저장이 비활성화된 경우 정보 메시지 표시
            showNotification(i18n.getMessage('autoSaveDisabled') + '. ' + i18n.getMessage('autoSaveSettings'), 'info');
        }
        
        return { isEnabled, interval };
    } catch (error) {
        console.error('자동 저장 상태 확인 오류:', error);
        showNotification(i18n.getMessage('autoSaveCheckError'), 'error');
        return { isEnabled: false, interval: 5 };
    }
}

// 간단한 상태 업데이트
async function updateSimpleStatus() {
    const statusIcon = document.getElementById('statusIcon');
    const statusText = document.getElementById('statusText');
    const settingsBtn = document.getElementById('settingsBtn');
    const logoutBtn = document.getElementById('logoutBtn');
    
    if (!statusIcon || !statusText || !settingsBtn || !logoutBtn) {
        console.error('상태 업데이트 요소를 찾을 수 없습니다');
        return;
    }
    
    // i18n 객체가 준비되지 않은 경우 대기
    if (typeof i18n === 'undefined') {
        console.log('i18n 객체가 준비되지 않음, 상태 업데이트 대기');
        return;
    }
    
    // 초기 상태 설정
    statusIcon.textContent = '●';
    statusIcon.style.color = '#6b7280';
    statusText.textContent = i18n.getMessage('checking');
    settingsBtn.style.display = 'none';
    logoutBtn.style.display = 'none';
    
    try {
        const token = await chrome.storage.local.get(['githubToken', 'encryptionKey', 'syncError']);
        
        if (token.githubToken && (!token.encryptionKey || token.syncError)) {
            statusIcon.style.color = '#f59e0b';
            statusText.textContent = i18n.getMessage(token.syncError || 'syncPassphraseRequired');
            settingsBtn.style.display = 'inline-block';
            settingsBtn.textContent = i18n.getMessage('settings');
            return;
        }

        if (token.githubToken) {
            try {
                // GitHub API로 사용자 정보 가져오기
                const response = await fetch('https://api.github.com/user', {
                    headers: {
                        'Authorization': `token ${token.githubToken}`,
                        'Accept': 'application/vnd.github.v3+json'
                    }
                });
                
                if (response.ok) {
                    const user = await response.json();
                    const encryptionStatus = i18n.getMessage('customKey');
                    statusIcon.textContent = '●';
                    statusIcon.style.color = '#10b981';
                    statusText.textContent = `${user.name || user.login} (${encryptionStatus})`;
                    settingsBtn.style.display = 'inline-block';
                    settingsBtn.textContent = i18n.getMessage('settings');
                    logoutBtn.style.display = 'inline-block';
                    logoutBtn.textContent = i18n.getMessage('logout');
                } else {
                    statusIcon.textContent = '●';
                    statusIcon.style.color = '#f59e0b';
                    statusText.textContent = i18n.getMessage('tokenError');
                    settingsBtn.style.display = 'inline-block';
                    settingsBtn.textContent = i18n.getMessage('reconfigure');
                    logoutBtn.style.display = 'none';
                }
            } catch {
                // 네트워크 오류 시에도 로컬 모드로 표시
                statusIcon.textContent = '●';
                statusIcon.style.color = '#6b7280';
                statusText.textContent = i18n.getMessage('localMode');
                settingsBtn.style.display = 'inline-block';
                settingsBtn.textContent = i18n.getMessage('githubSetup');
                logoutBtn.style.display = 'none';
            }
        } else {
            statusIcon.textContent = '●';
            statusIcon.style.color = '#6b7280';
            statusText.textContent = i18n.getMessage('localMode');
            settingsBtn.style.display = 'inline-block';
            settingsBtn.textContent = i18n.getMessage('githubSetup');
            logoutBtn.style.display = 'none';
        }
    } catch (error) {
        console.error('상태 업데이트 오류:', error);
        // 오류 발생 시에도 명확한 상태 표시
        statusIcon.textContent = '●';
        statusIcon.style.color = '#ef4444';
        statusText.textContent = i18n.getMessage('connectionError');
        settingsBtn.style.display = 'inline-block';
        settingsBtn.textContent = i18n.getMessage('settings');
        logoutBtn.style.display = 'none';
    }
}

// 로그아웃
async function handleLogout() {
    try {
        showLoading(true);
        
        // GitHub Token 삭제
        await chrome.storage.local.remove(['githubToken', 'gistIds', 'syncError']);
        
        // 즉시 UI 업데이트
        await updateSimpleStatus();
        await loadCurrentTabInfo();
        await loadSavedSessions();
        
        showNotification(i18n.getMessage('githubDisconnected'), 'success');
    } catch (error) {
        console.error('로그아웃 오류:', error);
        showNotification(i18n.getMessage('logoutError'), 'error');
        
        // 오류가 발생해도 강제로 로컬 모드로 전환
        try {
            await updateSimpleStatus();
            await loadCurrentTabInfo();
            await loadSavedSessions();
        } catch (fallbackError) {
            console.error('폴백 UI 업데이트 오류:', fallbackError);
        }
    } finally {
        showLoading(false);
    }
}

// 현재 탭 정보 로드
async function loadCurrentTabInfo() {
    try {
        const tabs = await chrome.tabs.query({});
        const windows = await chrome.windows.getAll();
        
        currentTabCount.textContent = tabs.length;
        currentWindowCount.textContent = windows.length;
        
        // 마지막 저장 시간 표시
        const lastSavedTime = await chrome.storage.local.get('lastSaved');
        if (lastSavedTime.lastSaved) {
            const date = new Date(lastSavedTime.lastSaved);
            lastSaved.textContent = formatDateTime(date);
        } else {
            lastSaved.textContent = i18n.getMessage('none');
        }
    } catch (error) {
        console.error('탭 정보 로드 오류:', error);
    }
}

// 저장된 세션 목록 로드
async function loadSavedSessions() {
    try {
        showLoading(true);
        
        const sessions = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ action: 'getSessions' }, (response) => {
                if (chrome.runtime.lastError) {
                    console.error('메시지 오류:', chrome.runtime.lastError);
                    resolve([]);
                } else {
                    resolve(response || []);
                }
            });
        });
        
        displaySessions(sessions);
    } catch (error) {
        console.error('세션 목록 로드 오류:', error);
        replaceSafeHtml(sessionsList, `<p class="error">${escapeHtml(i18n.getMessage('sessionsLoadError'))}</p>`);
    } finally {
        showLoading(false);
    }
}

// 세션 목록 표시
function displaySessions(sessions) {
    allSessions = sessions; // 전역 변수에 저장

    // 목록을 다시 그리면 체크박스도 새로 생긴다. 선택 상태를 같이 비우지 않으면
    // 화면엔 체크가 없는데 '삭제 (N)'이 살아있는 상태 불일치가 생긴다.
    selectedSessions.clear();
    updateSelectionButtons();

    if (sessions.length === 0) {
        replaceSafeHtml(sessionsList, `
            <div class="empty-state">
                <p>${escapeHtml(i18n.getMessage('noSavedSessions'))}</p>
                <p>${escapeHtml(i18n.getMessage('saveTabsPrompt'))}</p>
            </div>
        `);
        return;
    }
    
    const sessionsHTML = sessions.map(session => {
        const date = new Date(session.createdAt);
        const timeAgo = getTimeAgo(date);
        
        const sessionId = escapeHtml(session.id);
        const summary = i18n.getMessage('sessionSummary', [
            String(session.tabCount ?? 0),
            String(session.windowCount ?? 0)
        ]);

        return `
            <div class="session-item selectable" data-session-id="${sessionId}">
                <div class="session-header">
                    <input type="checkbox" class="session-checkbox" data-session-id="${sessionId}">
                    <span class="session-title">${escapeHtml(summary)}</span>
                </div>
                <div class="session-details">
                    <span>${escapeHtml(formatDateTime(date))}</span>
                </div>
                <div class="session-footer">
                    <span class="session-time">${escapeHtml(timeAgo)}</span>
                    <div class="session-actions">
                        <button class="btn btn-primary btn-small view-detail-btn" data-session-id="${sessionId}">
                            ${escapeHtml(i18n.getMessage('viewDetail'))}
                        </button>
                        <button class="btn btn-success btn-small restore-btn" data-session-id="${sessionId}">
                            ${escapeHtml(i18n.getMessage('restore'))}
                        </button>
                        <button class="btn btn-danger btn-small delete-btn" data-session-id="${sessionId}">
                            ${escapeHtml(i18n.getMessage('delete'))}
                        </button>
                    </div>
                </div>
            </div>
        `;
    }).join('');
    
    replaceSafeHtml(sessionsList, sessionsHTML);
    
    // 이벤트 리스너 추가
    addSessionEventListeners();
    addSessionSelectionEventListeners();
}

// 세션 이벤트 리스너 추가
function addSessionEventListeners() {
    // 상세보기 버튼 이벤트
    const viewDetailButtons = sessionsList.querySelectorAll('.view-detail-btn');
    viewDetailButtons.forEach(button => {
        button.addEventListener('click', async (e) => {
            e.preventDefault();
            const sessionId = button.getAttribute('data-session-id');
            await showSessionDetail(sessionId);
        });
    });
    
    // 복원 버튼 이벤트
    const restoreButtons = sessionsList.querySelectorAll('.restore-btn');
    restoreButtons.forEach(button => {
        button.addEventListener('click', async (e) => {
            e.preventDefault();
            const sessionId = button.getAttribute('data-session-id');
            await restoreSession(sessionId);
        });
    });
    
    // 삭제 버튼 이벤트
    const deleteButtons = sessionsList.querySelectorAll('.delete-btn');
    deleteButtons.forEach(button => {
        button.addEventListener('click', async (e) => {
            e.preventDefault();
            const sessionId = button.getAttribute('data-session-id');
            await deleteSession(sessionId);
        });
    });
}

// 시간 전 표시
function getTimeAgo(date) {
    const now = new Date();
    const diffInSeconds = Math.floor((now - date) / 1000);
    
    if (diffInSeconds < 60) return i18n.getMessage('justNow');
    if (diffInSeconds < 3600) return i18n.getMessage('minutesAgo', [Math.floor(diffInSeconds / 60).toString()]);
    if (diffInSeconds < 86400) return i18n.getMessage('hoursAgo', [Math.floor(diffInSeconds / 3600).toString()]);
    return i18n.getMessage('daysAgo', [Math.floor(diffInSeconds / 86400).toString()]);
}

// 세션 복원
async function restoreSession(sessionId) {
    try {
        showLoading(true);
        
        const result = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ 
                action: 'restoreSession', 
                sessionId: sessionId 
            }, (response) => {
                if (chrome.runtime.lastError) {
                    console.error('메시지 오류:', chrome.runtime.lastError);
                    resolve(null);
                } else {
                    resolve(response);
                }
            });
        });

        if (result && result.success) {
            // 열 수 없는 탭(chrome:// 등)이 있었으면 숨기지 않고 알린다.
            const message = result.skipped > 0
                ? i18n.getMessage('sessionRestoredWithSkipped', [String(result.restored), String(result.skipped)])
                : i18n.getMessage('sessionRestored');
            showNotification(message, 'success');
            window.close();
        } else {
            showNotification(i18n.getMessage('sessionRestoreError'), 'error');
        }
    } catch (error) {
        console.error('세션 복원 오류:', error);
        showNotification(i18n.getMessage('sessionRestoreError'), 'error');
    } finally {
        showLoading(false);
    }
}

// 세션 삭제
async function deleteSession(sessionId) {
    if (!confirm(i18n.getMessage('confirmDeleteSession'))) return;
    
    try {
        showLoading(true);
        
        const success = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ 
                action: 'deleteSession', 
                sessionId: sessionId 
            }, (response) => {
                if (chrome.runtime.lastError) {
                    console.error('메시지 오류:', chrome.runtime.lastError);
                    resolve(false);
                } else {
                    resolve(response);
                }
            });
        });
        
        if (success) {
            showNotification(i18n.getMessage('sessionDeleted'), 'success');
            await loadSavedSessions();
        } else {
            showNotification(i18n.getMessage('sessionDeleteError'), 'error');
        }
    } catch (error) {
        console.error('세션 삭제 오류:', error);
        showNotification(i18n.getMessage('sessionDeleteError'), 'error');
    } finally {
        showLoading(false);
    }
}

// 로딩 상태 표시/숨김
function showLoading(show) {
    loadingSpinner.style.display = show ? 'flex' : 'none';
}

// 알림 메시지 표시
let notificationTimer = null;
function showNotification(message, type = 'success') {
    notificationText.textContent = message;
    notification.className = `notification ${type}`;
    notification.style.display = 'block';

    // 이전 타이머를 안 지우면 앞 알림의 타이머가 뒤 알림을 일찍 닫는다.
    if (notificationTimer) clearTimeout(notificationTimer);
    notificationTimer = setTimeout(() => {
        notification.style.display = 'none';
        notificationTimer = null;
    }, 3000);
}

// 세션 상세 보기
async function showSessionDetail(sessionId) {
    try {
        showLoading(true);
        
        const sessions = await new Promise((resolve) => {
            chrome.runtime.sendMessage({ action: 'getSessions' }, (response) => {
                if (chrome.runtime.lastError) {
                    console.error('메시지 오류:', chrome.runtime.lastError);
                    resolve([]);
                } else {
                    resolve(response || []);
                }
            });
        });
        
        const session = sessions.find(s => s.id === sessionId);
        if (!session) {
            showNotification(i18n.getMessage('sessionRestoreError'), 'error');
            return;
        }
        currentSession = session;
        
        // 세션 상세 보기 표시 (팝업 내 하단에 나타나는 형태)
        const sessionDetailEl = document.getElementById('sessionDetail');
        if (sessionDetailEl) {
            // 내용 채우기
            const date = new Date(session.createdAt);
            const detailTitleEl = document.getElementById('detailTitle');
            const detailTimeEl = document.getElementById('detailTime');
            const detailTabCountEl = document.getElementById('detailTabCount');
            const detailWindowCountEl = document.getElementById('detailWindowCount');
            if (detailTitleEl) detailTitleEl.textContent = i18n.getMessage('sessionSummary', [String(session.tabCount ?? 0), String(session.windowCount ?? 0)]);
            if (detailTimeEl) detailTimeEl.textContent = formatDateTime(date);
            if (detailTabCountEl) detailTabCountEl.textContent = session.tabCount || 0;
            if (detailWindowCountEl) detailWindowCountEl.textContent = session.windowCount || 0;
            displayWindowTabs(session);
            sessionDetailEl.style.display = 'block';
            sessionDetailEl.classList.add('active');
            sessionDetailEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    } catch {
        showNotification(i18n.getMessage('sessionRestoreError'), 'error');
    } finally {
        showLoading(false);
    }
}

// 창별 탭 목록 표시
function displayWindowTabs(session) {
    const windowTabsList = document.getElementById('windowTabsList');
    if (!windowTabsList) {
        console.error('CRITICAL: windowTabsList 요소를 찾을 수 없습니다!');
        return;
    }

    try {
        let allTabs = [];
        
        // 모든 탭을 하나의 배열로 통합
        if (session.windows && Array.isArray(session.windows) && session.windows.length > 0) {
            session.windows.forEach((windowGroup, windowIndex) => {
                if (windowGroup.tabs && Array.isArray(windowGroup.tabs)) {
                    windowGroup.tabs.forEach(tab => {
                        allTabs.push({
                            ...tab,
                            windowIndex: windowIndex + 1
                        });
                    });
                }
            });
        } else if (session.tabs && Array.isArray(session.tabs) && session.tabs.length > 0) {
            allTabs = session.tabs.map(tab => ({
                ...tab,
                windowIndex: 1
            }));
        }
        
        // 전체선택 행과 탭 목록을 함께 생성
        const selectAllRow = `
            <div class="tab-select-all-row">
                <label><input type="checkbox" id="tabSelectAll" checked> ${escapeHtml(i18n.getMessage('selectAll'))}</label>
            </div>
        `;
        let tabsHTML = selectAllRow;

        if (allTabs.length > 0) {
            allTabs.forEach((tab, index) => {
                // title·url은 임의의 웹페이지가 정한 값이므로 반드시 이스케이프한다.
                tabsHTML += `
                    <div class="tab-item" data-tab-index="${index}">
                        <input type="checkbox" class="tab-checkbox" checked>
                        <div class="tab-content">
                            <div class="tab-title">${escapeHtml(tab.title || i18n.getMessage('noTitle'))}</div>
                            <div class="tab-url">${escapeHtml(tab.url || i18n.getMessage('noUrl'))}</div>
                        </div>
                        ${tab.pinned ? `<span class="tab-pinned">${escapeHtml(i18n.getMessage('pinnedTab'))}</span>` : ''}
                        ${tab.incognito ? `<span class="tab-pinned">${escapeHtml(i18n.getMessage('incognitoTab'))}</span>` : ''}
                        ${tab.groupId >= 0 ? `<span class="tab-pinned">[${escapeHtml((session.groups || []).find(g => g.id === tab.groupId)?.title || i18n.getMessage('tabGroup'))}]</span>` : ''}
                    </div>
                `;
            });
        } else {
            tabsHTML += `<div class="empty-state"><p>${escapeHtml(i18n.getMessage('noTabsInSession'))}</p></div>`;
        }

        replaceSafeHtml(windowTabsList, tabsHTML);
        
    } catch (e) {
        console.error('탭 목록 HTML 생성 중 오류:', e);
        replaceSafeHtml(windowTabsList, `
            <div class="tab-select-all-row">
                <label><input type="checkbox" id="tabSelectAll" checked> ${escapeHtml(i18n.getMessage('selectAll'))}</label>
            </div>
            <div class="empty-state"><p>${escapeHtml(i18n.getMessage('tabListRenderError'))}</p></div>
        `);
    }
    
    addFilterEventListeners();
    addTabSelectAllEventListeners();
}

// 상세보기 탭 전체선택 체크박스 동작
function addTabSelectAllEventListeners() {
    const tabSelectAll = document.getElementById('tabSelectAll');
    const tabCheckboxes = document.querySelectorAll('.tab-checkbox');

    // 전체선택 체크박스 클릭 시 모든 탭 체크박스 선택/해제
    if (tabSelectAll) {
        tabSelectAll.checked = true;
        tabSelectAll.indeterminate = false;
        tabSelectAll.addEventListener('change', () => {
            tabCheckboxes.forEach(cb => {
                cb.checked = tabSelectAll.checked;
            });
        });
    }

    // 개별 체크박스 변경 시 전체선택 체크박스 상태 갱신
    tabCheckboxes.forEach(cb => {
        cb.addEventListener('change', () => {
            const checkedCount = Array.from(tabCheckboxes).filter(c => c.checked).length;
            if (checkedCount === 0) {
                tabSelectAll.checked = false;
                tabSelectAll.indeterminate = false;
            } else if (checkedCount === tabCheckboxes.length) {
                tabSelectAll.checked = true;
                tabSelectAll.indeterminate = false;
            } else {
                tabSelectAll.checked = false;
                tabSelectAll.indeterminate = true;
            }
        });
    });
}

// 필터링 이벤트 리스너 추가
// filterInput은 재생성되지 않는 정적 요소라 상세보기를 열 때마다 리스너가 쌓인다.
let filterListenerAttached = false;
function addFilterEventListeners() {
    if (filterListenerAttached) return;
    filterListenerAttached = true;

    // URL 필터링
    filterInput.addEventListener('input', (e) => {
        const filterText = e.target.value.toLowerCase();
        const tabItems = windowTabsList.querySelectorAll('.tab-item');
        
        tabItems.forEach(item => {
            const title = item.querySelector('.tab-title').textContent.toLowerCase();
            const url = item.querySelector('.tab-url').textContent.toLowerCase();
            
            if (title.includes(filterText) || url.includes(filterText)) {
                item.style.display = 'flex';
            } else {
                item.style.display = 'none';
            }
        });
    });
}

// 선택된 탭만 복원
async function restoreSelectedTabs() {
    if (!currentSession) return;
    
    try {
        showLoading(true);
        
        const selectedTabs = [];
        const checkboxes = windowTabsList.querySelectorAll('.tab-checkbox:checked');
        
        checkboxes.forEach(checkbox => {
            const tabItem = checkbox.closest('.tab-item');
            const tabIndex = parseInt(tabItem.getAttribute('data-tab-index'));
            
            // 모든 탭을 하나의 배열로 통합
            let allTabs = [];
            if (currentSession.windows && Array.isArray(currentSession.windows)) {
                currentSession.windows.forEach(windowGroup => {
                    if (windowGroup.tabs && Array.isArray(windowGroup.tabs)) {
                        allTabs = allTabs.concat(windowGroup.tabs);
                    }
                });
            } else if (currentSession.tabs && Array.isArray(currentSession.tabs)) {
                allTabs = currentSession.tabs;
            }
            
            if (allTabs[tabIndex]) {
                selectedTabs.push(allTabs[tabIndex]);
            }
        });
        
        if (selectedTabs.length === 0) {
            showNotification(i18n.getMessage('noTabsSelected'), 'warning');
            return;
        }
        
        // 선택된 탭들 복원. 실제로 열린 개수만 세서 보고한다.
        // 시크릿 탭은 시크릿 창에, 일반 탭은 일반 창에 연다. 지금 창의 종류가 다르면 새 창을 만든다.
        let restored = 0;
        const opened = [];
        const openable = selectedTabs.filter(tab => tab.url && /^https?:\/\//.test(tab.url));
        const current = await chrome.windows.getCurrent();
        for (const incognito of [false, true]) {
            const group = openable.filter(tab => Boolean(tab.incognito) === incognito);
            let windowId = current.incognito === incognito ? current.id : null;
            try {
                for (const tab of group) {
                    if (windowId === null) {
                        const newWindow = await chrome.windows.create({ url: tab.url, incognito });
                        windowId = newWindow.id;
                        opened.push({ tabId: newWindow.tabs?.[0]?.id, groupId: tab.groupId });
                        if (tab.pinned && newWindow.tabs?.[0]) {
                            await chrome.tabs.update(newWindow.tabs[0].id, { pinned: true });
                        }
                    } else {
                        const created = await chrome.tabs.create({ windowId, url: tab.url, pinned: tab.pinned });
                        opened.push({ tabId: created.id, groupId: tab.groupId });
                    }
                    restored++;
                }
            } catch (error) {
                console.error('탭 복원 실패:', error);
            }
        }

        await regroupTabs(opened, currentSession.groups);

        const skipped = selectedTabs.length - restored;
        const message = skipped > 0
            ? i18n.getMessage('sessionRestoredWithSkipped', [String(restored), String(skipped)])
            : i18n.getMessage('tabsRestored', [String(restored)]);

        showNotification(message, restored > 0 ? 'success' : 'warning');
        if (restored > 0) window.close();
        
    } catch (error) {
        console.error('선택된 탭 복원 오류:', error);
        showNotification(i18n.getMessage('sessionRestoreError'), 'error');
    } finally {
        showLoading(false);
    }
}

// 세션 URL을 한 줄에 하나씩 클립보드에 복사한다. onlySelected면 체크된 탭만.
// 탭 목록의 data-tab-index는 displayWindowTabs가 만든 탭 순서와 같다.
async function copySessionUrls(onlySelected) {
    if (!currentSession) return;
    const allTabs = currentSession.windows?.length
        ? currentSession.windows.flatMap(windowGroup => windowGroup.tabs || [])
        : currentSession.tabs || [];
    const items = Array.from(windowTabsList.querySelectorAll('.tab-item'))
        .filter(item => !onlySelected || item.querySelector('.tab-checkbox').checked);
    const urls = items
        .map(item => allTabs[Number(item.getAttribute('data-tab-index'))]?.url)
        .filter(Boolean);

    if (urls.length === 0) {
        showNotification(i18n.getMessage('noTabsSelected'), 'warning');
        return;
    }
    try {
        await navigator.clipboard.writeText(urls.join('\n'));
        showNotification(i18n.getMessage('urlsCopied', [String(urls.length)]));
    } catch (error) {
        console.error('URL 복사 실패:', error);
        showNotification(i18n.getMessage('copyFailed'), 'error');
    }
}

// 목록으로 돌아가기
function backToList() {
    // 세션 상세 보기 숨기기
    const sessionDetailEl = document.getElementById('sessionDetail');
    if (sessionDetailEl) {
        sessionDetailEl.style.display = 'none';
        sessionDetailEl.classList.remove('active');
    }
    
    // 세션 목록으로 스크롤
    const sessionsCard = document.querySelector('.sessions-card');
    if (sessionsCard) {
        sessionsCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    
    currentSession = null;
}

// 키보드 단축키 추가
document.addEventListener('keydown', (e) => {
    // ESC 키로 상세보기 닫기
    if (e.key === 'Escape' && currentSession) {
        backToList();
    }
    
    // Ctrl+S로 빠른 저장
    if (e.ctrlKey && e.key === 's') {
        e.preventDefault();
        saveNowBtn.click();
    }
    
    // Enter 키로 필터링
    if (e.key === 'Enter' && document.activeElement === filterInput) {
        e.preventDefault();
        // 필터링 로직은 이미 input 이벤트로 처리됨
    }
});

// 이벤트 리스너들
document.getElementById('settingsBtn').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    showNotification(i18n.getMessage('settingsPageOpened'), 'success');
});

document.getElementById('backToList').addEventListener('click', backToList);
document.getElementById('restoreSelected').addEventListener('click', restoreSelectedTabs);
document.getElementById('restoreSession').addEventListener('click', () => restoreSession(currentSession?.id));
document.getElementById('deleteSession').addEventListener('click', () => deleteSession(currentSession?.id));
document.getElementById('copyAllUrls').addEventListener('click', () => copySessionUrls(false));
document.getElementById('copySelectedUrls').addEventListener('click', () => copySessionUrls(true));

document.getElementById('saveNowBtn').addEventListener('click', async () => {
    try {
        showLoading(true);
        const result = await chrome.runtime.sendMessage({ action: 'manualSave' });
        if (result) {
            showNotification(i18n.getMessage('tabsSaved'), 'success');
            await loadSavedSessions();
            await loadCurrentTabInfo(); // '마지막 저장' 표시를 바로 갱신
        } else {
            showNotification(i18n.getMessage('tabsSaveError'), 'error');
        }
    } catch (error) {
        console.error('탭 저장 오류:', error);
        showNotification(i18n.getMessage('tabsSaveProcessingError'), 'error');
    } finally {
        showLoading(false);
    }
});

document.getElementById('groupAllowBtn').addEventListener('click', () => {
    // 권한 요청은 클릭 직후 바로 불러야 한다(사용자 동작 안에서만 허용).
    chrome.permissions.request({ permissions: ['tabGroups'] });
    closeBanner('groupBanner', 'groupPromptDone');
});
document.getElementById('groupLaterBtn').addEventListener('click', () => closeBanner('groupBanner', 'groupPromptDone'));
document.getElementById('reviewRateBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://chromewebstore.google.com/detail/idilkfhikhppjciebljbfeejidkfalmd/reviews' });
    closeBanner('reviewBanner', 'reviewPromptDone');
});
document.getElementById('reviewStarBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://github.com/Blue-B/safekeep' });
    closeBanner('reviewBanner', 'reviewPromptDone');
});
document.getElementById('reviewCloseBtn').addEventListener('click', () => closeBanner('reviewBanner', 'reviewPromptDone'));

document.getElementById('checkAutoSaveBtn').addEventListener('click', async () => {
    await checkAutoSaveStatus();
});

document.getElementById('logoutBtn').addEventListener('click', handleLogout);

// 여러 세션 선택 관련 이벤트 리스너
selectAllBtn.addEventListener('click', toggleSelectAll);
deleteSelectedBtn.addEventListener('click', deleteSelectedSessions);
deleteAllBtn.addEventListener('click', deleteAllSessions);

// 세션 선택 이벤트 리스너 추가
function addSessionSelectionEventListeners() {
    const sessionCheckboxes = document.querySelectorAll('.session-checkbox');
    
    sessionCheckboxes.forEach(checkbox => {
        checkbox.addEventListener('change', (e) => {
            e.stopPropagation();
            const sessionId = e.target.dataset.sessionId;
            const sessionItem = e.target.closest('.session-item');
            
            if (e.target.checked) {
                sessionItem.classList.add('selected');
                selectedSessions.add(sessionId);
            } else {
                sessionItem.classList.remove('selected');
                selectedSessions.delete(sessionId);
            }
            
            updateSelectionButtons();
        });
    });
    
    // 세션 아이템 클릭 시 체크박스 토글
    document.querySelectorAll('.session-item').forEach(item => {
        item.addEventListener('click', (e) => {
            if (!e.target.classList.contains('session-checkbox') && 
                !e.target.classList.contains('btn')) {
                const checkbox = item.querySelector('.session-checkbox');
                if (checkbox) {
                    checkbox.checked = !checkbox.checked;
                    checkbox.dispatchEvent(new Event('change'));
                }
            }
        });
    });
}

// 전체 선택/해제
function toggleSelectAll() {
    const sessionCheckboxes = document.querySelectorAll('.session-checkbox');
    const allSelected = sessionCheckboxes.length > 0 && 
                       Array.from(sessionCheckboxes).every(cb => cb.checked);
    
    if (allSelected) {
        // 전체 해제
        sessionCheckboxes.forEach(checkbox => {
            checkbox.checked = false;
            checkbox.dispatchEvent(new Event('change'));
        });
        selectAllBtn.textContent = i18n.getMessage('selectAll');
    } else {
        // 전체 선택
        sessionCheckboxes.forEach(checkbox => {
            checkbox.checked = true;
            checkbox.dispatchEvent(new Event('change'));
        });
        selectAllBtn.textContent = i18n.getMessage('deselectAll');
    }
}

// 선택된 세션 삭제
async function deleteSelectedSessions() {
    if (selectedSessions.size === 0) {
        showNotification(i18n.getMessage('noSessionsSelected'), 'warning');
        return;
    }

    if (!confirm(i18n.getMessage('confirmDeleteSelected'))) {
        return;
    }
    
    showLoading(true);
    
    try {
        const sessionIds = Array.from(selectedSessions);
        const deletedCount = await chrome.runtime.sendMessage({
            action: 'deleteMultipleSessions',
            sessionIds: sessionIds
        });
        
        if (deletedCount > 0) {
            showNotification(i18n.getMessage('sessionsDeletedCount', [String(deletedCount)]), 'success');
            selectedSessions.clear();
            // 세션 목록 새로고침
            await loadSavedSessions();
        } else {
            showNotification(i18n.getMessage('sessionDeleteError'), 'error');
        }
    } catch (error) {
        console.error('선택된 세션 삭제 오류:', error);
        showNotification(i18n.getMessage('sessionDeleteError'), 'error');
    } finally {
        showLoading(false);
    }
}

// 선택 버튼 상태 업데이트
function updateSelectionButtons() {
    const selectedCount = selectedSessions.size;

    if (selectedCount > 0) {
        deleteSelectedBtn.textContent = i18n.getMessage('deleteWithCount', [String(selectedCount)]);
        deleteSelectedBtn.disabled = false;
    } else {
        deleteSelectedBtn.textContent = i18n.getMessage('deleteSelected');
        deleteSelectedBtn.disabled = true;
    }
}

// 전체 세션 삭제
async function deleteAllSessions() {
    if (allSessions.length === 0) {
        showNotification(i18n.getMessage('noSessionsToDelete'), 'warning');
        return;
    }

    if (!confirm(i18n.getMessage('confirmDeleteAll'))) {
        return;
    }
    
    showLoading(true);
    
    try {
        const sessionIds = allSessions.map(session => session.id);
        const deletedCount = await chrome.runtime.sendMessage({
            action: 'deleteMultipleSessions',
            sessionIds: sessionIds
        });
        
        if (deletedCount > 0) {
            showNotification(i18n.getMessage('allSessionsDeleted'), 'success');
            selectedSessions.clear();
            // 세션 목록 새로고침
            await loadSavedSessions();
        } else {
            showNotification(i18n.getMessage('sessionDeleteError'), 'error');
        }
    } catch (error) {
        console.error('전체 세션 삭제 오류:', error);
        showNotification(i18n.getMessage('sessionDeleteError'), 'error');
    } finally {
        showLoading(false);
    }
} 
/* global chrome */
// 복원한 탭을 저장 당시의 탭 그룹으로 다시 묶는다. background.js와 popup.js가 같이 쓴다.
// opened: [{ tabId, groupId }] (groupId는 저장 당시 값), groups: 세션에 저장된 그룹 정보
// 이름과 색은 선택 권한(tabGroups)이 있을 때만 되살린다. 없으면 이름 없는 그룹으로 묶는다.
globalThis.regroupTabs = async function regroupTabs(opened, groups = []) {
  const byGroup = new Map();
  for (const { tabId, groupId } of opened) {
    if (typeof tabId !== 'number' || typeof groupId !== 'number' || groupId < 0) continue;
    if (!byGroup.has(groupId)) byGroup.set(groupId, []);
    byGroup.get(groupId).push(tabId);
  }
  if (byGroup.size === 0) return;

  const canName = await chrome.permissions.contains({ permissions: ['tabGroups'] });
  for (const [savedId, tabIds] of byGroup) {
    try {
      const newId = await chrome.tabs.group({ tabIds });
      const info = (groups || []).find(g => g.id === savedId);
      if (canName && info) {
        await chrome.tabGroups.update(newId, { title: info.title, color: info.color, collapsed: info.collapsed });
      }
    } catch (error) {
      // 그룹을 못 만들어도 탭은 이미 열렸으니 복원 자체는 실패로 치지 않는다.
      console.error('탭 그룹 복원 실패:', error);
    }
  }
};

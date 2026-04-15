// ==UserScript==
// @name         PromptBox - 跨平台提示词管理器
// @namespace    https://promptbox.dev
// @version      2.4.0
// @description  修复焦点抢占BUG：自动记忆最后一次聚焦的输入框，点击面板不丢失光标位置
// @author       binotes
// @match        *://*.doubao.com/*
// @match        *://*.qianwen.com/chat*
// @match        *://tongyi.aliyun.com/wan/generate*
// @match        *://wuli.art/*
// @match        *://*.kimi.com/*
// @match        *://jimeng.jianying.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    // ==================== 全局配置 ====================
    const CONFIG = {
        STORAGE_KEY: 'promptbox_data',
        MAIN_BTN_SIZE: 36,
        PANEL_SIZE: { width: 560, height: 640 },
        GROUPS_WIDTH: 160,
        THEME_KEY: 'promptbox_theme'
    };

    // ==================== 全局状态 ====================
    let state = { groups: [] };
    let currentGroupId = 'default';
    let isDarkMode = false;
    let uiCreated = false;
    let lastFocusedInput = null;
    let dragState = { isDragging: false, el: null, startX: 0, startY: 0, startLeft: 0, startTop: 0 };

    // ==================== UI 隔离根容器 ====================
    function getUIRoot() {
        let root = document.getElementById('promptbox-root');
        if (!root) {
            root = document.createElement('div');
            root.id = 'promptbox-root';
            root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
            document.body.appendChild(root);
        }
        return root;
    }

    // ==================== 工具函数 ====================
    function uuid() { return 'g-' + Math.random().toString(36).slice(2, 10); }

    document.addEventListener('focusin', (e) => {
        const el = e.target;
        if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable || el.getAttribute('role') === 'textbox')) {
            lastFocusedInput = el;
        }
    });

    async function copyToClipboard(text) {
        try { await navigator.clipboard.writeText(text); showToast('✅ 已复制到剪切板'); }
        catch (e) {
            const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
            document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
            showToast('✅ 已复制到剪切板');
        }
    }

    function insertAtCursor(text, send = false) {
        let target = document.activeElement;
        const isEditable = target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.isContentEditable || target.getAttribute('role') === 'textbox');
        if (!isEditable) target = lastFocusedInput;
        if (!target) { showToast('💡 请先点击输入框聚焦'); return; }
        target.focus();

        let success = false;
        try { success = document.execCommand('insertText', false, text); } catch (e) {}
        if (!success) {
            if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') {
                const s = target.selectionStart ?? target.value.length, e = target.selectionEnd ?? s;
                target.value = target.value.slice(0, s) + text + target.value.slice(e);
                target.setSelectionRange(s + text.length, s + text.length);
            } else if (target.isContentEditable) {
                document.execCommand('insertHTML', false, text.replace(/\n/g, '<br>'));
            }
            target.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (send) {
            setTimeout(() => {
                target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                target.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
                const btn = document.querySelector('button[type="submit"], .send-btn, [data-testid="send"]');
                if (btn) btn.click();
            }, 20);
        }
    }

    function showToast(msg) {
        const t = document.createElement('div'); t.textContent = msg;
        t.style.cssText = 'position:fixed;bottom:60px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.75);color:#fff;padding:6px 12px;border-radius:20px;font-size:13px;z-index:2147483647;pointer-events:none;opacity:0;transition:opacity 0.2s;';
        document.body.appendChild(t); requestAnimationFrame(() => t.style.opacity = '1');
        setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 200); }, 1500);
    }

    // ==================== 数据与主题 ====================
    async function loadData() {
        try {
            const data = await GM_getValue(CONFIG.STORAGE_KEY, { groups: [] });
            if (!data.groups || !data.groups.length) { data.groups = [{ id: 'default', name: '默认分组', prompts: [] }]; await GM_setValue(CONFIG.STORAGE_KEY, data); }
            state = data; if (!currentGroupId && state.groups[0]) currentGroupId = state.groups[0].id;
        } catch (e) { console.error('加载失败:', e); }
    }
    async function saveData() { try { await GM_setValue(CONFIG.STORAGE_KEY, state); } catch (e) { console.error('保存失败:', e); } }

    function detectDarkMode() {
        const s = localStorage.getItem(CONFIG.THEME_KEY); if (s) { isDarkMode = s === 'dark'; return; }
        if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) { isDarkMode = true; return; }
        const bg = getComputedStyle(document.body).backgroundColor, rgb = bg.match(/[\d.]+/g);
        if (rgb?.length >= 3) isDarkMode = (parseInt(rgb[0])*299 + parseInt(rgb[1])*587 + parseInt(rgb[2])*114) / 1000 < 128;
    }
    function applyTheme() {
        const v = isDarkMode ? { '--pb-bg':'#1e1e1e','--pb-bg2':'#2d2d2d','--pb-text':'#e0e0e0','--pb-text-dim':'#b0b0b0','--pb-border':'#444','--pb-hover':'#3a3a3a','--pb-active-bg':'#007acc','--pb-active-text':'#fff' }
                             : { '--pb-bg':'#fff','--pb-bg2':'#f7f7f7','--pb-text':'#000','--pb-text-dim':'#666','--pb-border':'#e0e0e0','--pb-hover':'#f0f0f0','--pb-active-bg':'#e6f7ff','--pb-active-text':'#1976d2' };
        for (const [k,val] of Object.entries(v)) document.documentElement.style.setProperty(k, val);
    }
    function toggleDarkMode() {
        isDarkMode = !isDarkMode; localStorage.setItem(CONFIG.THEME_KEY, isDarkMode ? 'dark' : 'light'); applyTheme();
        const m = document.querySelector('.toggle-theme'); if (m) m.textContent = isDarkMode ? '☀️ 浅色模式' : '🌙 夜间模式';
    }

    // ==================== 样式注入 ====================
    function addStyles() {
        if (document.getElementById('pb-styles')) return;
        const css = `
            :root { --pb-font: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
            #promptbox-root > * { pointer-events: auto; }
            #promptbox-main-btn { width: ${CONFIG.MAIN_BTN_SIZE}px; height: ${CONFIG.MAIN_BTN_SIZE}px; border-radius: 50%; background: var(--pb-bg); position: fixed; right: 20px; bottom: 20px; display: flex; align-items: center; justify-content: center; cursor: move; box-shadow: 0 4px 12px rgba(0,0,0,0.15); z-index: 10; user-select: none; font-family: var(--pb-font); }
            #promptbox-main-btn:hover { transform: scale(1.05); }
            .promptbox-icon { font-size: 18px; color: var(--pb-text); }
            .promptbox-close-btn { width: 16px; height: 16px; border-radius: 50%; background: var(--pb-bg); color: var(--pb-text); font-size: 11px; position: absolute; top: -5px; right: -5px; display: none; align-items: center; justify-content: center; cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,0.15); }
            #promptbox-main-btn:hover .promptbox-close-btn { display: flex; }
            #promptbox-panel { width: ${CONFIG.PANEL_SIZE.width}px; height: ${CONFIG.PANEL_SIZE.height}px; position: fixed; right: 70px; bottom: 70px; background: var(--pb-bg); border-radius: 12px; box-shadow: 0 8px 24px rgba(0,0,0,0.15); display: none; flex-direction: column; overflow: hidden; z-index: 20; user-select: none; font-family: var(--pb-font); }
            /* ✅ 修复：右侧增加 4px 安全边距，确保关闭按钮不贴圆角曲线 */
            .promptbox-titlebar { width: 100%; height: 32px; background: var(--pb-bg2); border-bottom: 1px solid var(--pb-border); display: flex; align-items: center; justify-content: space-between; padding: 0 16px 0 12px; box-sizing: border-box; font-size: 14px; font-weight: 500; cursor: move; color: var(--pb-text); }
            .promptbox-titlebar-close { width: 20px; height: 20px; border-radius: 50%; display: flex; align-items: center; justify-content: center; cursor: pointer; font-size: 14px; color: var(--pb-text); }
            .promptbox-titlebar-close:hover { background: var(--pb-hover); }
            .promptbox-menu { position: relative; cursor: pointer; font-size: 18px; padding: 4px 8px; border-radius: 4px; color: var(--pb-text); }
            .promptbox-menu:hover { background: var(--pb-hover); }
            .promptbox-menu-dropdown { position: absolute; top: 24px; right: 0; background: var(--pb-bg); border: 1px solid var(--pb-border); border-radius: 6px; box-shadow: 0 4px 12px rgba(0,0,0,0.15); width: 140px; z-index: 30; display: none; }
            .promptbox-menu-dropdown.show { display: block; }
            .menu-item { padding: 8px 12px; cursor: pointer; font-size: 13px; color: var(--pb-text); display: flex; align-items: center; gap: 6px; }
            .menu-item:hover { background: var(--pb-hover); } .menu-item.danger { color: #f56c6c; } .menu-item.danger:hover { background: #ffe6e6; }
            .promptbox-body { display: flex; flex: 1; overflow: hidden; }
            .promptbox-groups { width: ${CONFIG.GROUPS_WIDTH}px; height: 100%; background: var(--pb-bg2); border-right: 1px solid var(--pb-border); overflow-y: auto; padding: 10px; box-sizing: border-box; }
            .promptbox-groups-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
            .promptbox-groups-header span { font-size: 12px; color: var(--pb-text-dim); }
            .btn-add-group { background: #409eff; color: #fff; border: none; border-radius: 4px; padding: 2px 8px; font-size: 12px; cursor: pointer; }
            .promptbox-group-item { padding: 8px 10px; margin: 2px 0; border-radius: 6px; cursor: pointer; font-size: 13px; display: flex; justify-content: space-between; align-items: center; color: var(--pb-text); }
            .promptbox-group-item:hover { background: var(--pb-hover); } .promptbox-group-item.active { background: var(--pb-active-bg); color: var(--pb-active-text); font-weight: 500; }
            .group-btn { background: none; border: none; cursor: pointer; font-size: 12px; padding: 2px; color: var(--pb-text); opacity: 0.7; } .group-btn:hover { opacity: 1; }
            .promptbox-prompts { flex: 1; height: 100%; background: var(--pb-bg); overflow-y: auto; padding: 12px; box-sizing: border-box; }
            .btn-add-prompt { width: 100%; padding: 8px; background: var(--pb-bg2); color: #409eff; border: 1px dashed #409eff; border-radius: 6px; cursor: pointer; font-size: 13px; margin-bottom: 8px; }
            .promptbox-item { display: flex; align-items: center; padding: 6px 8px; border-bottom: 1px solid var(--pb-border); cursor: pointer; font-size: 14px; color: var(--pb-text); }
            .promptbox-item:hover { background: var(--pb-hover); }
            .promptbox-item-icon { margin-right: 8px; font-size: 16px; cursor: pointer; }
            .promptbox-item-title { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; }
            .promptbox-item-btn { margin-left: 6px; font-size: 12px; background: none; border: none; cursor: pointer; color: var(--pb-text); opacity: 0.7; padding: 2px 6px; border-radius: 4px; }
            .promptbox-item-btn:hover { opacity: 1; background: var(--pb-hover); } .promptbox-item-btn.delete:hover { color: #f56c6c; background: #ffe6e6; }
            #promptbox-editor { position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.4); display: none; align-items: center; justify-content: center; z-index: 25; font-family: var(--pb-font); }
            #promptbox-editor.show { display: flex; }
            .editor-content { width: 420px; background: var(--pb-bg); padding: 20px; border-radius: 10px; box-shadow: 0 6px 20px rgba(0,0,0,0.2); display: flex; flex-direction: column; }
            .editor-title { margin-bottom: 10px; padding: 8px 12px; font-size: 14px; border: 1px solid var(--pb-border); border-radius: 6px; outline: none; background: var(--pb-bg2); color: var(--pb-text); }
            .editor-content-input { height: 200px; padding: 8px 12px; font-size: 14px; border: 1px solid var(--pb-border); border-radius: 6px; resize: vertical; outline: none; background: var(--pb-bg2); color: var(--pb-text); font-family: inherit; line-height: 1.5; }
            .editor-actions { margin-top: 12px; display: flex; justify-content: flex-end; gap: 10px; }
            .editor-actions button { padding: 6px 16px; font-size: 14px; cursor: pointer; border: none; border-radius: 6px; }
            .editor-save { background: #409eff; color: #fff; } .editor-cancel { background: var(--pb-bg2); color: var(--pb-text); }
        `;
        const s = document.createElement('style'); s.id = 'pb-styles'; s.textContent = css; (document.head || document.documentElement).appendChild(s);
    }

    // ==================== UI 创建 ====================
    function createUI() {
        if (uiCreated || document.getElementById('promptbox-root')) return;
        uiCreated = true; detectDarkMode(); applyTheme();
        const root = getUIRoot();

        const mainBtn = document.createElement('div'); mainBtn.id = 'promptbox-main-btn';
        mainBtn.innerHTML = `<span class="promptbox-icon">📦</span><div class="promptbox-close-btn">×</div>`;
        root.appendChild(mainBtn);

        mainBtn.addEventListener('mousedown', (e) => {
            if (e.target.classList.contains('promptbox-close-btn')) return;
            dragState = { isDragging: true, el: mainBtn, startX: e.clientX, startY: e.clientY, startLeft: mainBtn.offsetLeft, startTop: mainBtn.offsetTop };
            mainBtn.style.transition = 'none'; e.preventDefault();
        });
        document.addEventListener('mousemove', (e) => { if (!dragState.isDragging) return; dragState.el.style.left = (dragState.startLeft + e.clientX - dragState.startX) + 'px'; dragState.el.style.top = (dragState.startTop + e.clientY - dragState.startY) + 'px'; dragState.el.style.right = 'auto'; dragState.el.style.bottom = 'auto'; });
        document.addEventListener('mouseup', () => { dragState.isDragging = false; if(dragState.el) dragState.el.style.transition = ''; });

        mainBtn.querySelector('.promptbox-close-btn').addEventListener('click', (e) => { e.stopPropagation(); root.remove(); uiCreated = false; });
        mainBtn.addEventListener('click', (e) => {
            if (e.target.classList.contains('promptbox-close-btn')) return;
            const panel = document.getElementById('promptbox-panel'); if (!panel) return;
            panel.style.display = panel.style.display === 'flex' ? 'none' : 'flex';
            if (panel.style.display === 'flex') renderAll();
        });

        const panel = document.createElement('div'); panel.id = 'promptbox-panel';
        panel.innerHTML = `<div class="promptbox-titlebar"><span>📦 PromptBox</span><div style="display:flex;align-items:center;gap:8px;"><div class="promptbox-menu">⋮<div class="promptbox-menu-dropdown"><div class="menu-item import-json">📥 导入 JSON</div><div class="menu-item export-json">📤 导出 JSON</div><div class="menu-item toggle-theme">${isDarkMode ? '☀️ 浅色模式' : '🌙 夜间模式'}</div><div class="menu-item danger clear-data">🗑️ 清理数据</div></div></div><div class="promptbox-titlebar-close">×</div></div></div><div class="promptbox-body"><div class="promptbox-groups"></div><div class="promptbox-prompts"></div></div>`;
        root.appendChild(panel);

        const titleBar = panel.querySelector('.promptbox-titlebar');
        let pDragging = false, pDx, pDy;
        titleBar.addEventListener('mousedown', (e) => { pDragging = true; pDx = e.clientX - panel.offsetLeft; pDy = e.clientY - panel.offsetTop; panel.style.transition = 'none'; });
        document.addEventListener('mousemove', (e) => { if (!pDragging) return; panel.style.left = (e.clientX - pDx) + 'px'; panel.style.top = (e.clientY - pDy) + 'px'; panel.style.right = 'auto'; panel.style.bottom = 'auto'; });
        document.addEventListener('mouseup', () => { pDragging = false; panel.style.transition = ''; });
        panel.querySelector('.promptbox-titlebar-close').addEventListener('click', () => { panel.style.display = 'none'; });

        const menu = panel.querySelector('.promptbox-menu'), dropdown = panel.querySelector('.promptbox-menu-dropdown');
        menu.addEventListener('click', (e) => { e.stopPropagation(); dropdown.classList.toggle('show'); });
        document.addEventListener('click', (e) => { if (!menu.contains(e.target)) dropdown.classList.remove('show'); });
        panel.querySelector('.import-json').addEventListener('click', () => { importJSON(); dropdown.classList.remove('show'); });
        panel.querySelector('.export-json').addEventListener('click', () => { exportJSON(); dropdown.classList.remove('show'); });
        panel.querySelector('.toggle-theme').addEventListener('click', () => { toggleDarkMode(); dropdown.classList.remove('show'); });
        panel.querySelector('.clear-data').addEventListener('click', () => {
            if (confirm('⚠️ 确定清理所有数据？')) { state = { groups: [{ id: 'default', name: '默认分组', prompts: [] }] }; currentGroupId = 'default'; saveData(); renderAll(); showToast('✅ 已清理'); }
            dropdown.classList.remove('show');
        });

        const editor = document.createElement('div'); editor.id = 'promptbox-editor';
        editor.innerHTML = `<div class="editor-content"><input type="text" class="editor-title" placeholder="标题（留空自动取前 20 字）" maxlength="20"><textarea class="editor-content-input" placeholder="提示词内容..."></textarea><div class="editor-actions"><button class="editor-cancel">取消</button><button class="editor-save">保存</button></div></div>`;
        root.appendChild(editor);

        editor.querySelector('.editor-save').addEventListener('click', () => {
            let title = editor.querySelector('.editor-title').value.trim(), content = editor.querySelector('.editor-content-input').value.trim();
            if (!content) { showToast('⚠️ 请输入内容'); return; }
            if (!title) title = content.slice(0, 20) + (content.length > 20 ? '...' : '');
            const group = state.groups.find(g => g.id === currentGroupId); if (!group) { showToast('⚠️ 请先选分组'); return; }
            const pid = editor.dataset.pid;
            if (pid) { const p = group.prompts.find(x => x.id === pid); if (p) { p.title = title; p.content = content; } }
            else { group.prompts.push({ id: uuid(), title, content, createdAt: Date.now() }); }
            saveData(); closeEditor(); renderPrompts();
        });
        editor.querySelector('.editor-cancel').addEventListener('click', closeEditor);
        editor.addEventListener('click', (e) => { if (e.target === editor) closeEditor(); });
    }

    function closeEditor() { const e = document.getElementById('promptbox-editor'); e.classList.remove('show'); e.style.display = 'none'; e.dataset.pid = ''; e.querySelector('.editor-title').value = ''; e.querySelector('.editor-content-input').value = ''; }
    function openEditor(p = null) { const e = document.getElementById('promptbox-editor'); if (p) { e.dataset.pid = p.id; e.querySelector('.editor-title').value = p.title; e.querySelector('.editor-content-input').value = p.content; } else { e.dataset.pid = ''; e.querySelector('.editor-title').value = ''; e.querySelector('.editor-content-input').value = ''; } e.classList.add('show'); e.style.display = 'flex'; e.querySelector('.editor-title').focus(); }

    function renderAll() { applyTheme(); renderGroups(); renderPrompts(); }
    function renderGroups() {
        const c = document.querySelector('.promptbox-groups'); if (!c) return;
        c.innerHTML = `<div class="promptbox-groups-header"><span>分组</span><button class="btn-add-group">+</button></div><div id="pb-groups-list"></div>`;
        c.querySelector('.btn-add-group').onclick = () => { const n = prompt('分组名称：'); if (n?.trim()) { state.groups.push({ id: uuid(), name: n.trim(), prompts: [] }); saveData(); renderGroups(); if (currentGroupId === 'default' && !state.groups.find(g => g.id === 'default')) currentGroupId = state.groups[0].id; } };
        const list = c.querySelector('#pb-groups-list');
        state.groups.forEach(g => {
            const item = document.createElement('div'); item.className = 'promptbox-group-item' + (g.id === currentGroupId ? ' active' : '');
            item.innerHTML = `<span style="flex:1;overflow:hidden;text-overflow:ellipsis;">${g.name}</span><div><button class="group-btn edit">✏️</button><button class="group-btn del">🗑️</button></div>`;
            item.onclick = (e) => { if (!e.target.closest('button')) { currentGroupId = g.id; renderGroups(); renderPrompts(); } };
            item.querySelector('.edit').onclick = (e) => { e.stopPropagation(); const n = prompt('新名称：', g.name); if (n?.trim()) { g.name = n.trim(); saveData(); renderGroups(); } };
            item.querySelector('.del').onclick = (e) => { e.stopPropagation(); if (confirm(`删除 "${g.name}"？`)) { state.groups = state.groups.filter(x => x.id !== g.id); if (currentGroupId === g.id) currentGroupId = state.groups[0]?.id || 'default'; saveData(); renderGroups(); renderPrompts(); } };
            list.appendChild(item);
        });
    }
    function renderPrompts() {
        const c = document.querySelector('.promptbox-prompts'); if (!c) return;
        const g = state.groups.find(x => x.id === currentGroupId);
        if (!g) { c.innerHTML = '<div style="color:var(--pb-text-dim);text-align:center;padding:20px;">📭 暂无提示词</div>'; return; }
        c.innerHTML = `<button class="btn-add-prompt">+ 新建提示词</button><div id="pb-prompts-list"></div>`;
        c.querySelector('.btn-add-prompt').onclick = () => openEditor();
        const list = c.querySelector('#pb-prompts-list');
        [...g.prompts].sort((a,b) => b.createdAt - a.createdAt).forEach(p => {
            const item = document.createElement('div'); item.className = 'promptbox-item';
            item.innerHTML = `<span class="promptbox-item-icon">📄</span><span class="promptbox-item-title">${p.title}</span><button class="promptbox-item-btn edit">编辑</button><button class="promptbox-item-btn delete">删除</button>`;
            item.querySelector('.promptbox-item-icon').onclick = (e) => { e.stopPropagation(); copyToClipboard(p.content); };
            const t = item.querySelector('.promptbox-item-title'); t.onclick = (e) => { e.stopPropagation(); insertAtCursor(p.content, false); }; t.ondblclick = (e) => { e.stopPropagation(); insertAtCursor(p.content, true); };
            item.querySelector('.edit').onclick = (e) => { e.stopPropagation(); openEditor(p); };
            item.querySelector('.delete').onclick = (e) => { e.stopPropagation(); if (confirm('删除此提示词？')) { g.prompts = g.prompts.filter(x => x.id !== p.id); saveData(); renderPrompts(); } };
            list.appendChild(item);
        });
    }

    function importJSON() { const i = document.createElement('input'); i.type = 'file'; i.accept = '.json'; i.onchange = (e) => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { try { const j = JSON.parse(r.result); if (!j.groups) throw new Error('格式错误'); state = j; saveData(); renderAll(); showToast('✅ 导入成功'); } catch (err) { showToast('❌ ' + err.message); } }; r.readAsText(f); }; i.click(); }
    function exportJSON() { const b = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }), u = URL.createObjectURL(b); const a = document.createElement('a'); a.href = u; a.download = `promptbox_${new Date().toISOString().slice(0,10)}.json`; a.click(); URL.revokeObjectURL(u); }

    function init() { addStyles(); loadData().then(createUI); }
    setTimeout(init, 1000);
})();
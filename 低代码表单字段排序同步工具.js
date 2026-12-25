// ==UserScript==
// @name         低代码表单字段排序同步工具
// @namespace    https://raw.githubusercontent.com/Jobiter/lowcodeAutoSync/
// @version      0..0.1
// @description  设计页同步排序+导出权限+查看页面；列表页跳转设计页；权限矩阵子表字段带前缀扁平展示
// @author    BAY-TWO
// @updateURL    https://raw.githubusercontent.com/Jobiter/lowcodeAutoSync/refs/heads/main/%E4%BD%8E%E4%BB%A3%E7%A0%81%E8%A1%A8%E5%8D%95%E5%AD%97%E6%AE%B5%E6%8E%92%E5%BA%8F%E5%90%8C%E6%AD%A5%E5%B7%A5%E5%85%B7.js
// @downloadURL  https://raw.githubusercontent.com/Jobiter/lowcodeAutoSync/refs/heads/main/%E4%BD%8E%E4%BB%A3%E7%A0%81%E8%A1%A8%E5%8D%95%E5%AD%97%E6%AE%B5%E6%8E%92%E5%BA%8F%E5%90%8C%E6%AD%A5%E5%B7%A5%E5%85%B7.js
// @match        https://lc.hbairport.com:21443/*
// @grant        none
// @run-at       document-end
// ==/UserScript==

(function() {
    'use strict';

    // =========================================================
    //  全局配置区
    // =========================================================
    const CONFIG = {
        corpId: 'ding105b974096e3c84535c2f4657eb6378f',
        tokenKey: 'token',
        colSep: '\t',
        requestTimeout: 10000,
        routeDebounceMs: 100,
        observerConfig: { childList: true, subtree: false },
        debug: false,

        FIELD_TYPE: {
            TITLE: 203,
            SHEET: 201,
            GROUP: 200,
            ASSOCIATE_QUERY: 90,
            TABS: 500,
            DESCRIPTION: 202
        },

        ACTIVITY_TYPE: {
            START: 'START',
            END: 'END',
            PARTICIPANT: 'PARTICIPANT'
        },

        PERM_KEYS: {
            VISIBLE: 'visible',
            EDITABLE: 'editable',
            REQUIRED: 'required'
        },

        RESPONSE_FIELD: {
            ERR_CODE: 'errcode',
            ERR_MSG: 'errmsg',
            DATA: 'data'
        },

        hotkey: {
            sync: { key: 's' },
            jump: { key: 'e' }
        },

        topExcludeCodes: ['workflowInstanceId', 'sequenceStatus', 'ownerDeptQueryCode', 'id'],
        childExcludeCodes: ['sortKey', 'parentId', 'id'],
        topFixedOrder: ['name', 'sequenceNo', 'creater', 'createdTime', 'modifier', 'modifiedTime', 'owner', 'ownerDeptId', 'createdDeptId'],
        childFixedOrder: ['name', 'sequenceNo', 'creater', 'createdTime', 'modifier', 'modifiedTime', 'createdDeptId'],

        selectors: {
            designToolbar: '.options-box',
            listTopBar: '#ContentTop',
            publishBtn: '.ant-btn-primary'
        },

        btnIds: {
            syncSort: 'sort-sync-btn',
            exportPerm: 'sort-export-perm-btn',
            viewPage: 'sort-view-btn',
            jumpDesign: 'sort-jump-btn'
        },

        btnText: {
            syncSort: '同步排序',
            exportPerm: '导出权限',
            viewPage: '查看页面',
            jumpDesign: '设计页面'
        },

        api: {
            sheetGet: '/api/api/app/bizsheet/get',
            sortKeys: '/api/api/app/bizproperty/sortkeys',
            workflowActivity: '/api/api/runtime/workflow/get_wfActivity_bySchemaCode'
        }
    };

    // =========================================================
    //  日志模块
    // =========================================================
    const Logger = (function() {
        const PREFIX = '[低代码工具]';

        function format(args) {
            return [PREFIX, ...args];
        }

        return {
            info(...args) {
                if (CONFIG.debug) console.info(...format(args));
            },
            error(...args) {
                console.error(...format(args));
            },
            warn(...args) {
                if (CONFIG.debug) console.warn(...format(args));
            }
        };
    })();

    // =========================================================
    //  通用工具函数
    // =========================================================
    const Utils = {
        safeParse(jsonStr, fallback = null) {
            try {
                return JSON.parse(jsonStr);
            } catch (e) {
                Logger.error('JSON解析失败', e);
                return fallback;
            }
        },

        debounce(fn, delay) {
            let timer = null;
            return function(...args) {
                clearTimeout(timer);
                timer = setTimeout(() => fn.apply(this, args), delay);
            };
        },

        safeGetStorage(key) {
            try {
                return localStorage.getItem(key);
            } catch (e) {
                Logger.warn('localStorage读取失败', e);
                return null;
            }
        },

        fetchWithTimeout(url, options, timeout = CONFIG.requestTimeout) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeout);
            return fetch(url, { ...options, signal: controller.signal })
                .finally(() => clearTimeout(timeoutId));
        },

        getAuthHeaders(token) {
            return {
                'Authorization': `Bearer ${token}`,
                'x-lowcode-corpid': CONFIG.corpId
            };
        },

        async request(url, options = {}, needAuth = true) {
            const headers = { ...(options.headers || {}) };
            if (needAuth) {
                const token = this.safeGetStorage(CONFIG.tokenKey);
                if (!token) {
                    throw new Error('未找到有效 Token，请先登录系统后重试');
                }
                Object.assign(headers, this.getAuthHeaders(token));
            }

            const response = await this.fetchWithTimeout(url, {
                ...options,
                headers,
                credentials: 'include'
            });

            if (!response.ok) {
                throw new Error(`请求失败：${response.status} ${response.statusText}`);
            }

            const text = await response.text();
            const result = this.safeParse(text, null);

            if (result === null) {
                Logger.error('接口返回非JSON格式', text.slice(0, 200));
                throw new Error('接口返回格式异常，请检查登录状态');
            }

            if (result[CONFIG.RESPONSE_FIELD.ERR_CODE] !== 0) {
                throw new Error(result[CONFIG.RESPONSE_FIELD.ERR_MSG] || '接口请求失败');
            }

            return result;
        },

        buildQueryString(params) {
            const sp = new URLSearchParams();
            Object.entries(params).forEach(([key, value]) => {
                if (value !== undefined && value !== null) {
                    sp.append(key, String(value));
                }
            });
            return sp.toString();
        },

        async writeClipboard(htmlContent, plainText) {
            try {
                if (navigator.clipboard && window.ClipboardItem && window.isSecureContext) {
                    await navigator.clipboard.write([
                        new ClipboardItem({
                            'text/html': new Blob([htmlContent], { type: 'text/html' }),
                            'text/plain': new Blob([plainText], { type: 'text/plain' })
                        })
                    ]);
                } else {
                    const ta = document.createElement('textarea');
                    ta.value = plainText;
                    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    ta.remove();
                }
            } catch (e) {
                Logger.error('剪贴板写入失败', e);
                UI.showToast('剪贴板写入失败', 'error');
                throw e;
            }
        }
    };

    // =========================================================
    //  路由解析模块（已修改：新增sheetCode提取）
    // =========================================================
    const Router = {
        parseDesignCodes() {
            // 更新正则：提取 form-design 后的第三段路径作为 sheetCode
            const match = location.hash.match(/\/apps\/model\/([^/]+)\/([^/]+)\/form-design\/([^/]+)/);
            return match ? {
                appCode: match[1],
                schemaCode: match[2],
                sheetCode: match[3]
            } : null;
        },

        parseListCodes() {
            const match = location.href.match(/\/application\/([^/]+)\/application-list\/([^/?#]+)/);
            if (match) return { appCode: match[1], schemaCode: match[2] };

            try {
                const params = new URLSearchParams(location.search);
                const schemaCode = params.get('code');
                const appMatch = location.href.match(/\/application\/([^/]+)\//);
                if (schemaCode && appMatch) {
                    Logger.info('路由备用解析生效', appMatch[1], schemaCode);
                    return { appCode: appMatch[1], schemaCode };
                }
            } catch (e) {
                Logger.error('路由备用解析失败', e);
            }
            return null;
        },

        getSchemaCode() {
            const codes = this.parseDesignCodes() || this.parseListCodes();
            return codes ? codes.schemaCode : '';
        },

        isDesignPage() {
            return location.href.includes('form-design');
        },

        isListPage() {
            return location.href.includes('application-list');
        }
    };

    // =========================================================
    //  样式注入
    // =========================================================
    (function injectStyles() {
        if (document.getElementById('sort-btn-style')) return;
        const style = document.createElement('style');
        style.id = 'sort-btn-style';
        style.textContent = `
            .sort-tool-btn {
                background: #ffffff;
                border: 1px solid #d9d9d9;
                color: #111218;
                margin-left: 8px;
            }
            .sort-tool-btn:hover {
                border-color: #faad14;
                color: #faad14;
            }
            .sort-tool-btn[hidden] {
                display: none;
            }
            ${CONFIG.selectors.listTopBar} { position: relative; }

            .sort-toast {
                position: fixed;
                top: 40px;
                left: 50%;
                transform: translateX(-50%);
                z-index: 999999;
                display: flex;
                align-items: center;
                gap: 10px;
                height: 40px;
                padding: 0 20px;
                box-sizing: border-box;
                background: #ffffff;
                border-radius: 6px;
                box-shadow: 0 2px 12px rgba(0, 0, 0, 0.12);
                font-size: 14px;
                color: #111218;
                animation: toastIn 0.25s ease forwards;
            }
            .sort-toast .toast-icon {
                width: 20px;
                height: 20px;
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
                font-weight: bold;
                font-size: 13px;
                line-height: 1;
                flex-shrink: 0;
                color: #ffffff;
            }
            .sort-toast.toast-success .toast-icon { background: #10b981; }
            .sort-toast.toast-error .toast-icon { background: #EF4444; }

            @keyframes toastIn {
                from { opacity: 0; transform: translate(-50%, -10px); }
                to { opacity: 1; transform: translate(-50%, 0); }
            }
            @keyframes toastOut {
                from { opacity: 1; transform: translate(-50%, 0); }
                to { opacity: 0; transform: translate(-50%, -10px); }
            }
        `;
        document.head.appendChild(style);
    })();

    // =========================================================
    //  UI 交互模块
    // =========================================================
    const UI = (function() {
        let toastEl = null;
        let toastTimer = null;

        const domCache = {
            designToolbar: null,
            listTopBar: null
        };

        function getDesignToolbar() {
            if (!domCache.designToolbar || !document.contains(domCache.designToolbar)) {
                domCache.designToolbar = document.querySelector(CONFIG.selectors.designToolbar);
            }
            return domCache.designToolbar;
        }

        function getListTopBar() {
            if (!domCache.listTopBar || !document.contains(domCache.listTopBar)) {
                domCache.listTopBar = document.querySelector(CONFIG.selectors.listTopBar);
            }
            return domCache.listTopBar;
        }

        function clearCache() {
            domCache.designToolbar = null;
            domCache.listTopBar = null;
        }

        function showToast(message, type = 'success') {
            if (!toastEl) {
                toastEl = document.createElement('div');
                toastEl.innerHTML = `
                    <span class="toast-icon"></span>
                    <span class="toast-text"></span>
                `;
                document.body.appendChild(toastEl);
            }

            clearTimeout(toastTimer);
            toastEl.className = `sort-toast toast-${type}`;
            toastEl.querySelector('.toast-icon').textContent = type === 'success' ? '✓' : '✕';
            toastEl.querySelector('.toast-text').textContent = message;
            toastEl.style.animation = 'toastIn 0.25s ease forwards';

            toastTimer = setTimeout(() => {
                toastEl.style.animation = 'toastOut 0.2s ease forwards';
            }, 1500);
        }

        function createToolButton(id, text, onClick, insertAfter) {
            let btn = document.getElementById(id);
            if (btn) return btn;

            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = id;
            btn.className = 'ant-btn sort-tool-btn';
            btn.innerHTML = `<span>${text}</span>`;
            btn.addEventListener('click', onClick);

            if (insertAfter && insertAfter.parentNode) {
                insertAfter.after(btn);
            } else if (insertAfter) {
                insertAfter.parentNode.appendChild(btn);
            }

            return btn;
        }

        function createDesignButtons() {
            const container = getDesignToolbar();
            if (!container) return false;

            if (document.getElementById(CONFIG.btnIds.syncSort) &&
                document.getElementById(CONFIG.btnIds.exportPerm) &&
                document.getElementById(CONFIG.btnIds.viewPage)) {
                return true;
            }

            const publishBtn = container.querySelector(CONFIG.selectors.publishBtn);

            const syncBtn = createToolButton(
                CONFIG.btnIds.syncSort,
                CONFIG.btnText.syncSort,
                Business.handleSync,
                publishBtn || container.lastElementChild
            );

            const exportBtn = createToolButton(
                CONFIG.btnIds.exportPerm,
                CONFIG.btnText.exportPerm,
                Business.handleExportPermission,
                syncBtn
            );

            createToolButton(
                CONFIG.btnIds.viewPage,
                CONFIG.btnText.viewPage,
                Business.handleViewPage,
                exportBtn
            );

            return true;
        }

        function removeDesignButtons() {
            [CONFIG.btnIds.syncSort, CONFIG.btnIds.exportPerm, CONFIG.btnIds.viewPage].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.remove();
            });
        }

        function createListButton() {
            const container = getListTopBar();
            if (!container) return false;

            const existing = document.getElementById(CONFIG.btnIds.jumpDesign);
            if (existing && container.contains(existing)) return true;

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.id = CONFIG.btnIds.jumpDesign;
            btn.className = 'ant-btn sort-tool-btn';
            btn.style.cssText = `
                position: absolute;
                right: 12px;
                top: 50%;
                transform: translateY(-50%);
                margin: 0;
                z-index: 10;
            `;
            btn.innerHTML = `<span>${CONFIG.btnText.jumpDesign}</span>`;
            btn.addEventListener('click', Business.handleJumpDesign);
            container.appendChild(btn);

            return true;
        }

        function removeListButton() {
            const el = document.getElementById(CONFIG.btnIds.jumpDesign);
            if (el) el.remove();
        }

        return {
            showToast,
            createDesignButtons,
            removeDesignButtons,
            createListButton,
            removeListButton,
            clearCache
        };
    })();

    // =========================================================
    //  数据处理模块
    // =========================================================
    const DataProcessor = {
        flattenAttributes(rawAttrs) {
            const result = {};
            const traverse = (controlsObj) => {
                Object.keys(controlsObj).forEach(key => {
                    const control = controlsObj[key];
                    result[key] = control;
                    if (control.type === CONFIG.FIELD_TYPE.TABS && Array.isArray(control.panels)) {
                        control.panels.forEach(panel => {
                            if (panel.controls && typeof panel.controls === 'object') {
                                traverse(panel.controls);
                            }
                        });
                    }
                });
            };
            traverse(rawAttrs);
            return result;
        },

        expandLayout(layout, attrs) {
            const codes = [];
            if (!Array.isArray(layout)) return codes;

            layout.forEach(row => {
                if (!Array.isArray(row)) return;
                row.forEach(code => {
                    const attr = attrs[code];
                    if (!attr) return;

                    if (attr.type === CONFIG.FIELD_TYPE.TABS && Array.isArray(attr.panels)) {
                        attr.panels.forEach(panel => {
                            const panelCodes = this.expandLayout(panel.layout, attrs);
                            codes.push(...panelCodes);
                        });
                    } else {
                        codes.push(code);
                    }
                });
            });
            return codes;
        },

        parseLayoutData(sheetData) {
            const rawAttrs = Utils.safeParse(sheetData.publishedAttributesJson, {});
            const rawLayout = Utils.safeParse(sheetData.publishedViewJson, []);

            const attrs = this.flattenAttributes(rawAttrs);
            const allCodes = this.expandLayout(rawLayout, attrs);
            const layoutCodes = allCodes.filter(code => {
                const attr = attrs[code];
                if (!attr) return false;
                if (attr.type === CONFIG.FIELD_TYPE.GROUP) return false;
                if (attr.type === CONFIG.FIELD_TYPE.TITLE) return false;
                if (attr.type === CONFIG.FIELD_TYPE.ASSOCIATE_QUERY) return false;
                if (attr.type === CONFIG.FIELD_TYPE.DESCRIPTION) return false;
                return true;
            });

            return { attrs, layoutCodes };
        },

        buildSortPayload(sheetData, schemaCode) {
            const { attrs, layoutCodes } = this.parseLayoutData(sheetData);

            const businessTopCodes = layoutCodes.filter(code => {
                const attr = attrs[code];
                if (!attr) return false;
                if (attr.type === CONFIG.FIELD_TYPE.SHEET) return true;
                if (CONFIG.topExcludeCodes.includes(code)) return false;
                if (CONFIG.topFixedOrder.includes(code)) return false;
                return true;
            });

            const finalTopCodes = [...CONFIG.topFixedOrder, ...businessTopCodes];

            const child = {};
            Object.keys(attrs).forEach(code => {
                const attr = attrs[code];
                if (attr.type === CONFIG.FIELD_TYPE.SHEET && attr.columns?.length) {
                    const childBusinessCodes = attr.columns
                        .map(col => col.key)
                        .filter(colCode => {
                            if (CONFIG.childExcludeCodes.includes(colCode)) return false;
                            if (CONFIG.childFixedOrder.includes(colCode)) return false;
                            return true;
                        });
                    child[code] = [...CONFIG.childFixedOrder, ...childBusinessCodes].join(',');
                }
            });

            return {
                schemaCode,
                codes: finalTopCodes.join(','),
                child
            };
        },

        parseFieldStructure(sheetData) {
            const { attrs, layoutCodes } = this.parseLayoutData(sheetData);
            const blocks = [];

            layoutCodes.forEach(code => {
                const attr = attrs[code];
                if (!attr) return;

                if (attr.type === CONFIG.FIELD_TYPE.SHEET) {
                    blocks.push({
                        type: 'sheet',
                        name: attr.options?.name || '',
                        code,
                        fields: (attr.columns || []).map(col => ({
                            name: col.options?.name || '',
                            code: col.key || ''
                        }))
                    });
                } else {
                    blocks.push({
                        type: 'main',
                        name: attr.options?.name || '',
                        code
                    });
                }
            });

            return {
                schemaName: sheetData.name || '',
                schemaCode: sheetData.code || '',
                blocks
            };
        },

        mainRunLength(blocks, i) {
            let n = 0;
            while (i + n < blocks.length && blocks[i + n].type === 'main') n++;
            return n;
        },

        countTotalRows(blocks) {
            return blocks.reduce((sum, b) => {
                return sum + (b.type === 'sheet' ? b.fields.length : 1);
            }, 0);
        },

        buildPlainText(structure) {
            const { schemaName, schemaCode, blocks } = structure;
            const lines = [];
            let firstRow = true;

            blocks.forEach((b, i) => {
                if (b.type === 'sheet') {
                    b.fields.forEach((field, idx) => {
                        if (idx === 0) {
                            lines.push(['', b.name, b.code, field.name, field.code].join(CONFIG.colSep));
                        } else {
                            lines.push(['', '', '', field.name, field.code].join(CONFIG.colSep));
                        }
                    });
                    firstRow = false;
                } else {
                    const prev = blocks[i - 1];
                    const isRunStart = !(prev && prev.type === 'main');
                    if (isRunStart) {
                        lines.push([firstRow ? schemaName : '', '主表', schemaCode, b.name, b.code].join(CONFIG.colSep));
                    } else {
                        lines.push(['', '', '', b.name, b.code].join(CONFIG.colSep));
                    }
                    firstRow = false;
                }
            });

            return lines.join('\n');
        },

        buildHtmlTable(structure) {
            const { schemaName, schemaCode, blocks } = structure;
            const totalRows = this.countTotalRows(blocks);
            let html = '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:微软雅黑;font-size:14px;">';
            let rowIndex = 0;

            blocks.forEach((b, i) => {
                if (b.type === 'sheet') {
                    b.fields.forEach((field, idx) => {
                        html += '<tr>';
                        if (rowIndex === 0) {
                            html += `<td rowspan="${totalRows}" style="text-align:center;vertical-align:middle;font-weight:bold;">${schemaName}</td>`;
                        }
                        if (idx === 0) {
                            html += `<td rowspan="${b.fields.length}" style="text-align:center;vertical-align:middle;">${b.name}</td>`;
                            html += `<td rowspan="${b.fields.length}" style="text-align:center;vertical-align:middle;">${b.code}</td>`;
                        }
                        html += `<td>${field.name}</td>`;
                        html += `<td>${field.code}</td>`;
                        html += '</tr>';
                        rowIndex++;
                    });
                } else {
                    const prev = blocks[i - 1];
                    const isRunStart = !(prev && prev.type === 'main');
                    const runLen = this.mainRunLength(blocks, i);

                    html += '<tr>';
                    if (rowIndex === 0) {
                        html += `<td rowspan="${totalRows}" style="text-align:center;vertical-align:middle;font-weight:bold;">${schemaName}</td>`;
                    }
                    if (isRunStart) {
                        html += `<td rowspan="${runLen}" style="text-align:center;vertical-align:middle;">主表</td>`;
                        html += `<td rowspan="${runLen}" style="text-align:center;vertical-align:middle;">${schemaCode}</td>`;
                    }
                    html += `<td>${b.name}</td>`;
                    html += `<td>${b.code}</td>`;
                    html += '</tr>';
                    rowIndex++;
                }
            });

            html += '</table>';
            return html;
        },

        extractFieldRows(activityList) {
            const rows = [];
            if (!activityList.length) return rows;
            const firstActivity = activityList[0];
            const permissions = firstActivity.propertyPermissions || [];

            permissions.forEach(prop => {
                if (prop.subPropertyPermissions && prop.subPropertyPermissions.length) {
                    prop.subPropertyPermissions.forEach(sub => {
                        rows.push({
                            propertyName: `${prop.propertyName}.${sub.propertyName}`,
                            propertyCode: `${prop.propertyCode}.${sub.propertyCode}`
                        });
                    });
                } else {
                    rows.push({
                        propertyName: prop.propertyName,
                        propertyCode: prop.propertyCode
                    });
                }
            });

            return rows;
        },

        buildPermMap(activity) {
            const map = new Map();
            const permissions = activity.propertyPermissions || [];
            const { VISIBLE, EDITABLE, REQUIRED } = CONFIG.PERM_KEYS;

            permissions.forEach(prop => {
                map.set(prop.propertyCode, {
                    visible: prop[VISIBLE],
                    editable: prop[EDITABLE],
                    required: prop[REQUIRED]
                });

                if (prop.subPropertyPermissions && prop.subPropertyPermissions.length) {
                    prop.subPropertyPermissions.forEach(sub => {
                        map.set(`${prop.propertyCode}.${sub.propertyCode}`, {
                            visible: sub[VISIBLE],
                            editable: sub[EDITABLE],
                            required: sub[REQUIRED]
                        });
                    });
                }
            });

            return map;
        },

        buildPermissionMatrix(workflowData) {
            const { START, END } = CONFIG.ACTIVITY_TYPE;
            const activities = (workflowData || []).filter(a =>
                a.activityType !== START && a.activityType !== END
            );

            if (!activities.length) {
                return { activities: [], plainText: '', html: '' };
            }

            const fieldRows = this.extractFieldRows(activities);
            const permMaps = activities.map(a => ({
                activityCode: a.activityCode,
                activityName: a.activityName,
                map: this.buildPermMap(a)
            }));

            const headerCols = ['字段名称', '字段编码'];
            permMaps.forEach(p => {
                headerCols.push(`${p.activityName}(${p.activityCode})-可见`);
                headerCols.push(`${p.activityName}(${p.activityCode})-只读`);
                headerCols.push(`${p.activityName}(${p.activityCode})-必填`);
            });

            const bodyRows = fieldRows.map(row => {
                const line = [row.propertyName, row.propertyCode];
                permMaps.forEach(p => {
                    const perm = p.map.get(row.propertyCode) || { visible: false, editable: false, required: false };
                    const visible = perm.visible ? '✓' : '';
                    const readonly = perm.visible && !perm.editable ? '✓' : '';
                    const required = perm.required ? '✓' : '';
                    line.push(visible, readonly, required);
                });
                return line;
            });

            const plainLines = [
                headerCols.join(CONFIG.colSep),
                ...bodyRows.map(r => r.join(CONFIG.colSep))
            ];

            let html = '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;font-family:微软雅黑;font-size:12px;white-space:nowrap;">';
            html += '<tr>';
            html += '<th rowspan="2" style="background:#f5f7fa;">字段名称</th>';
            html += '<th rowspan="2" style="background:#f5f7fa;">字段编码</th>';
            permMaps.forEach(p => {
                html += `<th colspan="3" style="background:#f5f7fa;">${p.activityName}<br/>(${p.activityCode})</th>`;
            });
            html += '</tr>';
            html += '<tr>';
            permMaps.forEach(() => {
                html += '<th style="background:#fafafa;">可见</th>';
                html += '<th style="background:#fafafa;">只读</th>';
                html += '<th style="background:#fafafa;">必填</th>';
            });
            html += '</tr>';

            bodyRows.forEach(row => {
                html += '<tr>';
                row.forEach((cell, idx) => {
                    const align = idx < 2 ? 'left' : 'center';
                    html += `<td style="text-align:${align};">${cell}</td>`;
                });
                html += '</tr>';
            });
            html += '</table>';

            return {
                activities,
                plainText: plainLines.join('\n'),
                html
            };
        }
    };

    // =========================================================
    //  业务逻辑模块（已修改：sheetCode从路由提取）
    // =========================================================
    const Business = {
        async handleSync() {
            const btn = document.getElementById(CONFIG.btnIds.syncSort);
            try {
                // 从设计页路由中完整提取 appCode、schemaCode、sheetCode
                const designCodes = Router.parseDesignCodes();
                if (!designCodes) {
                    UI.showToast('无法从当前URL中提取页面参数，请确认在表单设计页面', 'error');
                    return;
                }
                const { schemaCode, sheetCode } = designCodes;
                if (!schemaCode || !sheetCode) {
                    UI.showToast('无法从当前URL中提取表单编码或子表编码，请确认在表单设计页面', 'error');
                    return;
                }

                if (btn) {
                    btn.disabled = true;
                    btn.innerHTML = '<span>同步中...</span>';
                }

                // 使用路由提取的 sheetCode 作为接口参数
                const query = Utils.buildQueryString({ schemaCode, sheetCode });
                const sheetResult = await Utils.request(`${CONFIG.api.sheetGet}?${query}`);
                const sheetData = sheetResult[CONFIG.RESPONSE_FIELD.DATA] || {};

                const structure = DataProcessor.parseFieldStructure(sheetData);
                const plainText = DataProcessor.buildPlainText(structure);
                const htmlTable = DataProcessor.buildHtmlTable(structure);
                await Utils.writeClipboard(htmlTable, plainText);

                Logger.info('剪贴板纯文本：', plainText);

                const submitBody = DataProcessor.buildSortPayload(sheetData, schemaCode);
                Logger.info('提交排序参数：', JSON.stringify(submitBody, null, 2));

                const sortResult = await Utils.request(CONFIG.api.sortKeys, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(submitBody)
                });

                Logger.info('排序同步结果：', JSON.stringify(sortResult, null, 2));
                UI.showToast('同步排序成功', 'success');

            } catch (error) {
                UI.showToast(`操作失败：${error.message}`, 'error');
                Logger.error('同步排序异常', error);
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = `<span>${CONFIG.btnText.syncSort}</span>`;
                }
            }
        },

        handleViewPage() {
            const codes = Router.parseDesignCodes();
            if (!codes?.appCode || !codes?.schemaCode) {
                UI.showToast('未能从当前地址解析应用编码或表单编码，请检查 URL', 'error');
                return;
            }
            const targetUrl = `${location.origin}/application/${codes.appCode}/application-list/${codes.schemaCode}`;
            Logger.info('跳转列表页面：', targetUrl);
            location.href = targetUrl;
        },

        handleJumpDesign() {
            const codes = Router.parseListCodes();
            if (!codes?.appCode || !codes?.schemaCode) {
                UI.showToast('未能从当前地址解析应用编码或表单编码，请检查 URL', 'error');
                return;
            }
            const targetUrl = `${location.origin}/admin/#/apps/model/${codes.appCode}/${codes.schemaCode}/form-design/${codes.schemaCode}`;
            Logger.info('跳转设计页面：', targetUrl);
            location.href = targetUrl;
        },

        async handleExportPermission() {
            const btn = document.getElementById(CONFIG.btnIds.exportPerm);
            try {
                const schemaCode = Router.getSchemaCode();
                if (!schemaCode) {
                    UI.showToast('无法从当前URL提取 schemaCode，请在设计页使用', 'error');
                    return;
                }

                if (btn) {
                    btn.disabled = true;
                    btn.innerHTML = '<span>导出中...</span>';
                }

                const query = Utils.buildQueryString({ schemaCode });
                const result = await Utils.request(`${CONFIG.api.workflowActivity}?${query}`);
                const matrix = DataProcessor.buildPermissionMatrix(result[CONFIG.RESPONSE_FIELD.DATA]);

                if (!matrix.activities.length) {
                    UI.showToast('未找到有效审批节点', 'error');
                    return;
                }

                await Utils.writeClipboard(matrix.html, matrix.plainText);
                Logger.info('权限矩阵纯文本：', matrix.plainText);
                UI.showToast(`权限矩阵已导出（${matrix.activities.length} 个节点）`, 'success');

            } catch (error) {
                UI.showToast(`导出失败：${error.message}`, 'error');
                Logger.error('导出权限矩阵异常', error);
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = `<span>${CONFIG.btnText.exportPerm}</span>`;
                }
            }
        }
    };

    // =========================================================
    //  快捷键模块
    // =========================================================
    const Hotkey = {
        init() {
            document.addEventListener('keydown', (e) => {
                const isMod = e.ctrlKey || e.metaKey;
                if (!isMod) return;

                const key = e.key.toLowerCase();

                if (key === CONFIG.hotkey.sync.key && e.shiftKey) {
                    if (Router.isDesignPage()) {
                        e.preventDefault();
                        Business.handleSync();
                    }
                }

                if (key === CONFIG.hotkey.jump.key && !e.shiftKey) {
                    e.preventDefault();
                    if (Router.isDesignPage()) {
                        Business.handleViewPage();
                    } else if (Router.isListPage()) {
                        Business.handleJumpDesign();
                    }
                }
            });
            Logger.info('快捷键已注册');
        }
    };

    // =========================================================
    //  页面生命周期管理
    // =========================================================
    const Lifecycle = (function() {
        let designObserver = null;
        let listObserver = null;
        let mountTimer = null;
        let routeDebounced = null;

        function clearTimers() {
            if (mountTimer) {
                clearTimeout(mountTimer);
                mountTimer = null;
            }
        }

        function startDesignObserver() {
            stopDesignObserver();
            const container = document.querySelector(CONFIG.selectors.designToolbar);
            if (!container) return;

            UI.createDesignButtons();
            designObserver = new MutationObserver(() => {
                UI.createDesignButtons();
            });
            designObserver.observe(container, CONFIG.observerConfig);
        }

        function stopDesignObserver() {
            if (designObserver) {
                designObserver.disconnect();
                designObserver = null;
            }
        }

        function startListObserver() {
            stopListObserver();
            const container = document.querySelector(CONFIG.selectors.listTopBar);
            if (!container) return;

            UI.createListButton();
            listObserver = new MutationObserver(() => {
                UI.createListButton();
            });
            listObserver.observe(container, CONFIG.observerConfig);
        }

        function stopListObserver() {
            if (listObserver) {
                listObserver.disconnect();
                listObserver = null;
            }
        }

        function setupRouteListener() {
            const originalPushState = history.pushState;
            history.pushState = function() {
                originalPushState.apply(this, arguments);
                window.dispatchEvent(new Event('routechange'));
            };

            const originalReplaceState = history.replaceState;
            history.replaceState = function() {
                originalReplaceState.apply(this, arguments);
                window.dispatchEvent(new Event('routechange'));
            };

            routeDebounced = Utils.debounce(() => init(), CONFIG.routeDebounceMs);
            window.addEventListener('routechange', routeDebounced);
            window.addEventListener('popstate', routeDebounced);
            window.addEventListener('hashchange', routeDebounced);
        }

        function init() {
            clearTimers();
            stopDesignObserver();
            stopListObserver();
            UI.clearCache();

            if (Router.isDesignPage()) {
                UI.removeListButton();
                if (!UI.createDesignButtons()) {
                    const tryMount = () => {
                        if (!Router.isDesignPage()) return;
                        if (document.querySelector(CONFIG.selectors.designToolbar)) {
                            startDesignObserver();
                        } else {
                            mountTimer = setTimeout(tryMount, 300);
                        }
                    };
                    tryMount();
                } else {
                    startDesignObserver();
                }
            } else if (Router.isListPage()) {
                UI.removeDesignButtons();
                if (!UI.createListButton()) {
                    const tryMount = () => {
                        if (!Router.isListPage()) return;
                        if (document.querySelector(CONFIG.selectors.listTopBar)) {
                            startListObserver();
                        } else {
                            mountTimer = setTimeout(tryMount, 300);
                        }
                    };
                    tryMount();
                } else {
                    startListObserver();
                }
            } else {
                UI.removeDesignButtons();
                UI.removeListButton();
            }
        }

        function destroy() {
            clearTimers();
            stopDesignObserver();
            stopListObserver();

            if (routeDebounced) {
                window.removeEventListener('routechange', routeDebounced);
                window.removeEventListener('popstate', routeDebounced);
                window.removeEventListener('hashchange', routeDebounced);
            }

            UI.removeDesignButtons();
            UI.removeListButton();

            const styleEl = document.getElementById('sort-btn-style');
            if (styleEl) styleEl.remove();

            Logger.info('脚本已销毁');
        }

        return {
            setupRouteListener,
            init,
            destroy
        };
    })();

    // =========================================================
    //  启动
    // =========================================================
    Lifecycle.setupRouteListener();
    Hotkey.init();

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => Lifecycle.init());
    } else {
        Lifecycle.init();
    }

})();

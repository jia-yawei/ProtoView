/**
 * @file export-ctrl.js
 * @brief ProtoView 全局统一协议 PDF 规格书导出中心 (Universal PDF Spec Exporter)
 * @author DeepMind Pair Programming
 */
(function(global) {
    'use strict';

    const ProtoView = global.ProtoView || {};
    ProtoView.Controllers = ProtoView.Controllers || {};

    const showToast = ProtoView.showToast || global.showToast || function(){};

    // 内部状态
    let currentExportProtocol = null;
    let exportRootProtocol = null;
    let exportVersionChangeBound = false;
    let currentExportHtml = '';

    // DOM 引用
    let exportModal;
    let exportModalProtoName, exportModalProtoBadge;
    let exportModalVersionWrap, exportModalVersionSelect;
    let exportPreviewContainer, exportRenderedPreview;
    let btnPrintPreviewHtml;

    function initDOMElements() {
        exportModal = document.getElementById('protocol-export-modal') || document.getElementById('arinc-export-md-modal');
        exportModalProtoName = document.getElementById('export-modal-proto-name');
        exportModalProtoBadge = document.getElementById('export-modal-proto-badge');
        exportModalVersionWrap = document.getElementById('export-modal-version-wrap');
        exportModalVersionSelect = document.getElementById('export-modal-version-select');

        exportPreviewContainer = document.getElementById('export-preview-container');
        exportRenderedPreview = document.getElementById('export-rendered-preview');
        btnPrintPreviewHtml = document.getElementById('btn-print-preview-html');
    }

    /**
     * 为未知或通用协议 (如 CAN 或通用总线) 兜底生成 Markdown 与 HTML 规范
     */
    function generateGenericMarkdown(p) {
        let md = `# ${p.name || '通信协议'} ${p.product ? `[所属产品: ${p.product}]` : ''}\n\n`;
        md += `> 类型: ${p.type || 'Bus'} | 设备: ${p.device || p.source || '-'} | 周期: ${p.period || 20}ms\n\n`;
        if (p.description) md += `**协议说明**: ${p.description}\n\n`;

        const packets = p.packets || p.frames || [];
        if (packets.length === 0) {
            md += `> 暂无数据报文。\n\n`;
            return md;
        }

        packets.forEach((pkt, idx) => {
            md += `### ${idx + 1}. 报文/数据包: ${pkt.name || `报文 ${idx + 1}`}\n\n`;
            const items = pkt.words || pkt.fields || pkt.signals || [];
            if (items.length > 0) {
                md += `| 序号 | 字段/信号名称 | 编码/标识 | 类型 | 单位 | 说明 |\n`;
                md += `| :---: | :--- | :---: | :---: | :---: | :--- |\n`;
                items.forEach((it, iIdx) => {
                    md += `| ${iIdx + 1} | ${it.name || '未命名'} | ${it.label || it.key || it.offset || '-'} | ${it.dataType || '-'} | ${it.unit || '-'} | ${it.remark || '-'} |\n`;
                });
                md += `\n`;
            }
        });
        return md;
    }

    function generateGenericHtml(p, mdText) {
        return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <title>${p.name || '通信协议'} - ICD 规格书</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 24px; background: #f8fafc; color: #1e293b; }
    .container { max-width: 960px; margin: 0 auto; background: #fff; padding: 32px; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
    .no-print { display: flex; justify-content: space-between; margin-bottom: 20px; }
    .btn { background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 4px; cursor: pointer; font-weight: bold; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px; font-size: 13px; }
    th { background: #f1f5f9; }
    @media print { .no-print { display: none; } body { background: #fff; padding: 0; } .container { box-shadow: none; max-width: 100%; } }
  </style>
</head>
<body>
  <div class="container">
    <div class="no-print">
      <span><strong>通信协议 ICD 规格书</strong></span>
      <button class="btn" onclick="window.print()">🖨️ 打印 / 另存为 PDF</button>
    </div>
    <h1>${p.name || '通信协议'}</h1>
    <p>总线类型: <b>${p.type || '-'}</b> | 所属产品: <b>${p.product || '-'}</b> | 对端设备: <b>${p.device || '-'}</b></p>
    <hr>
    <div>
      ${mdText.replace(/\n/g, '<br>')}
    </div>
  </div>
</body>
</html>`;
    }

    /**
     * 核心统一导出弹窗呼出函数
     * 支持传入协议对象、协议 ID，或自动从当前活跃视图捕获
     */
    async function openProtocolExportModal(protoOrId) {
        initDOMElements();

        let p = null;
        if (protoOrId && typeof protoOrId === 'object' && protoOrId.name) {
            p = protoOrId;
        } else if (protoOrId !== undefined && protoOrId !== null && protoOrId !== '') {
            p = await (window.dbHelper ? window.dbHelper.getProtocol(protoOrId) : null);
        }

        // 若未指定，从当前活跃视图中智能获取活跃协议
        if (!p) {
            const viewerView = document.getElementById('protocol-viewer-view');
            const arincView = document.getElementById('arinc429-view');
            const serialView = document.getElementById('serial-view');
            const canView = document.getElementById('can-view');

            if (viewerView && viewerView.classList.contains('active')) {
                if (ProtoView.Controllers.Viewer && ProtoView.Controllers.Viewer.getCurrentProtocol) {
                    p = ProtoView.Controllers.Viewer.getCurrentProtocol();
                }
            } else if (canView && canView.classList.contains('active')) {
                if (ProtoView.Controllers.Can && ProtoView.Controllers.Can.getCurrentProtocol) {
                    p = ProtoView.Controllers.Can.getCurrentProtocol();
                }
            } else if (serialView && serialView.classList.contains('active')) {
                if (ProtoView.Controllers.Serial && ProtoView.Controllers.Serial.getCurrentProtocol) {
                    p = ProtoView.Controllers.Serial.getCurrentProtocol();
                }
            } else if (arincView && arincView.classList.contains('active')) {
                if (ProtoView.Controllers.Arinc && ProtoView.Controllers.Arinc.getCurrentProtocol) {
                    p = ProtoView.Controllers.Arinc.getCurrentProtocol();
                }
            }

            // 二次兜底
            if (!p && ProtoView.Controllers.Can && ProtoView.Controllers.Can.getCurrentProtocol) {
                p = ProtoView.Controllers.Can.getCurrentProtocol();
            }
            if (!p && ProtoView.Controllers.Arinc && ProtoView.Controllers.Arinc.getCurrentProtocol) {
                p = ProtoView.Controllers.Arinc.getCurrentProtocol();
            }
            if (!p && ProtoView.Controllers.Serial && ProtoView.Controllers.Serial.getCurrentProtocol) {
                p = ProtoView.Controllers.Serial.getCurrentProtocol();
            }
            if (!p && ProtoView.Controllers.Viewer && ProtoView.Controllers.Viewer.getCurrentProtocol) {
                p = ProtoView.Controllers.Viewer.getCurrentProtocol();
            }
        }

        if (!p) {
            showToast('请先选择或创建一个通信协议', 'warning');
            return;
        }

        currentExportProtocol = p;

        // 生成 PDF 打印 HTML 内容
        if (p.type === 'ARINC429' && typeof Arinc429Helper !== 'undefined') {
            currentExportHtml = Arinc429Helper.generateHtmlSpec(p);
        } else if (p.type === 'Serial' && typeof SerialHelper !== 'undefined' && typeof SerialHelper.generateHtmlSpec === 'function') {
            currentExportHtml = SerialHelper.generateHtmlSpec(p);
        } else if (p.type === 'CAN' && typeof CanHelper !== 'undefined' && typeof CanHelper.generateHtmlSpec === 'function') {
            currentExportHtml = CanHelper.generateHtmlSpec(p);
        } else {
            currentExportHtml = generateGenericHtml(p, generateGenericMarkdown(p));
        }

        // 渲染弹窗头部元数据
        if (exportModalProtoName) {
            const verDisplay = p.version ? ` [${p.version}${p._isHistoricalSnapshot ? ' 历史快照' : ''}]` : '';
            exportModalProtoName.textContent = (p.name || '未命名协议') + verDisplay;
            exportModalProtoName.title = (p.name || '') + verDisplay;
        }

        // 尝试捕获 root 协议实体（带有完整的 archivedVersions）
        let root = p._rootProtocol || null;
        if (!root) {
            if (p.archivedVersions && Array.isArray(p.archivedVersions)) {
                root = p;
            } else if (p.id) {
                if (ProtoView.Controllers && ProtoView.Controllers.Viewer && ProtoView.Controllers.Viewer.getRootProtocol) {
                    const vr = ProtoView.Controllers.Viewer.getRootProtocol();
                    if (vr && (vr.id === p.id || String(vr.id) === String(p.id))) root = vr;
                }
                if (!root && window.currentArincProtocol && String(window.currentArincProtocol.id) === String(p.id)) {
                    root = window.currentArincProtocol;
                }
                if (!root && window.currentSerialProtocol && String(window.currentSerialProtocol.id) === String(p.id)) {
                    root = window.currentSerialProtocol;
                }
            }
        }
        if (!root) root = p;
        exportRootProtocol = root;

        renderExportVersionSelect(p);

        if (exportModalProtoBadge) {
            const isArinc = p.type === 'ARINC429';
            const isSerial = p.type === 'Serial' || ['RS422', 'RS485', 'RS232', 'UART'].includes(p.type);
            let typeLabel = 'ARINC429';
            if (isArinc) {
                typeLabel = 'ARINC429';
            } else if (isSerial) {
                typeLabel = p.subType || (['RS422', 'RS485', 'RS232', 'UART'].includes(p.type) ? p.type : 'RS485');
            } else if (p.type === 'CAN') {
                typeLabel = 'CAN';
            }
            exportModalProtoBadge.textContent = typeLabel;
            exportModalProtoBadge.className = `viewer-type-pill ${isArinc ? 'pill-arinc' : (isSerial ? 'pill-serial' : 'pill-can')}`;
        }

        // 渲染预览内容（使用独立 iframe 100% 还原 PDF 打印排版，支持顺畅上下滚动）
        if (exportRenderedPreview) {
            const previewHtml = currentExportHtml.replace(
                '</style>',
                '.no-print-bar { display: none !important; } html, body { height: auto !important; min-height: 100%; overflow-y: auto !important; } body { padding: 16px !important; }</style>'
            );
            exportRenderedPreview.innerHTML = '';
            const iframe = document.createElement('iframe');
            iframe.style.width = '100%';
            iframe.style.height = '100%';
            iframe.style.minHeight = '420px';
            iframe.style.border = 'none';
            iframe.style.display = 'block';
            iframe.srcdoc = previewHtml;
            exportRenderedPreview.appendChild(iframe);
        }

        if (exportPreviewContainer) {
            exportPreviewContainer.style.display = 'block';
        }

        // 打开弹窗
        if (exportModal) {
            exportModal.classList.add('active');
        }
    }

    /**
     * 执行打印或另存为 PDF
     */
    function doPrintOrSavePdf() {
        if (!currentExportProtocol || !currentExportHtml) {
            showToast('暂无有效的协议规格书可打印', 'warning');
            return;
        }

        const printWin = window.open('', '_blank');
        if (printWin) {
            printWin.document.open();
            printWin.document.write(currentExportHtml);
            printWin.document.close();
            printWin.focus();
            setTimeout(() => {
                printWin.print();
            }, 350);
        } else {
            // 被拦截回退
            window.print();
        }
    }

    function formatCompactTime(ts) {
        if (!ts) return '';
        const d = new Date(ts);
        if (isNaN(d.getTime())) return '';
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const h = String(d.getHours()).padStart(2, '0');
        const min = String(d.getMinutes()).padStart(2, '0');
        return `${m}-${day} ${h}:${min}`;
    }

    /**
     * 渲染导出弹窗顶部的协议版本选择下拉控件
     */
    function renderExportVersionSelect(p) {
        if (!exportModalVersionSelect) exportModalVersionSelect = document.getElementById('export-modal-version-select');
        if (!exportModalVersionWrap) exportModalVersionWrap = document.getElementById('export-modal-version-wrap');
        if (!exportModalVersionSelect) return;

        const archives = (exportRootProtocol && Array.isArray(exportRootProtocol.archivedVersions)) ? exportRootProtocol.archivedVersions : [];
        if (archives.length === 0) {
            if (exportModalVersionWrap) exportModalVersionWrap.style.display = 'none';
            return;
        }

        if (exportModalVersionWrap) exportModalVersionWrap.style.display = 'inline-flex';
        exportModalVersionSelect.innerHTML = '';

        const isModified = (ProtoView.ArchiveManager && typeof ProtoView.ArchiveManager.hasChangesAgainstArchived === 'function')
            ? ProtoView.ArchiveManager.hasChangesAgainstArchived(exportRootProtocol)
            : Boolean(exportRootProtocol.hasUnarchivedChanges);

        // 1. 最新修改工作副本选项
        const optWorking = document.createElement('option');
        optWorking.value = '__working__';
        if (isModified || !exportRootProtocol.isArchived) {
            optWorking.textContent = `${exportRootProtocol.version || 'v1.0'}* (最新修改副本)`;
        } else {
            optWorking.textContent = `${exportRootProtocol.version || 'v1.0'} (正式生效基准)`;
        }
        exportModalVersionSelect.appendChild(optWorking);

        // 2. 依次添加各历史归档快照
        archives.forEach((av, idx) => {
            if (!isModified && exportRootProtocol.isArchived && idx === 0 && av.version === exportRootProtocol.version) {
                return;
            }
            const opt = document.createElement('option');
            opt.value = `archived_${idx}`;
            const timeStr = formatCompactTime(av.archivedAt);
            const isBase = (idx === 0 && isModified);
            opt.textContent = `${av.version || 'v1.0'} · ${timeStr} ${isBase ? '(归档基准)' : '(历史快照)'}`;
            exportModalVersionSelect.appendChild(opt);
        });

        // 选定当前导出的版本对应的值
        if (p._isHistoricalSnapshot && p._snapshotIndex !== undefined) {
            exportModalVersionSelect.value = `archived_${p._snapshotIndex}`;
        } else {
            exportModalVersionSelect.value = '__working__';
        }

        if (!exportVersionChangeBound) {
            exportVersionChangeBound = true;
            exportModalVersionSelect.addEventListener('change', (e) => {
                const val = e.target.value;
                if (!exportRootProtocol) return;
                let targetData = exportRootProtocol;
                if (val.startsWith('archived_')) {
                    const idx = parseInt(val.replace('archived_', ''), 10);
                    const av = (exportRootProtocol.archivedVersions && exportRootProtocol.archivedVersions[idx]) ? exportRootProtocol.archivedVersions[idx] : null;
                    if (av && av.data) {
                        const snap = JSON.parse(JSON.stringify(av.data));
                        targetData = Object.assign({}, snap, {
                            id: exportRootProtocol.id,
                            name: snap.name || exportRootProtocol.name,
                            type: snap.type || exportRootProtocol.type,
                            subType: snap.subType || exportRootProtocol.subType,
                            product: exportRootProtocol.product || snap.product || '',
                            device: snap.device || exportRootProtocol.device || '',
                            version: av.version || snap.version || exportRootProtocol.version,
                            archivedVersions: exportRootProtocol.archivedVersions,
                            _isHistoricalSnapshot: true,
                            _snapshotIndex: idx,
                            _snapshotVersion: av.version || 'v1.0',
                            _snapshotDate: av.archivedAt,
                            _snapshotAuthor: av.author,
                            _snapshotComment: av.comment,
                            _rootProtocol: exportRootProtocol
                        });
                    }
                }
                openProtocolExportModal(targetData);
            });
        }
    }

    /**
     * 统一绑定导出中心事件
     */
    function bindExportEvents() {
        initDOMElements();

        if (btnPrintPreviewHtml) {
            btnPrintPreviewHtml.addEventListener('click', doPrintOrSavePdf);
        }

        // 统一为工作台及阅读模式工具栏的各导出按钮绑定同一触发入口
        const bindTrigger = (id) => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('click', (e) => {
                    e.preventDefault();
                    openProtocolExportModal();
                });
            }
        };

        bindTrigger('btn-viewer-export');
        bindTrigger('btn-viewer-export-md');
        bindTrigger('btn-arinc-export');
        bindTrigger('btn-serial-export');
        bindTrigger('btn-serial-export-json');
    }

    // 控制器接口暴露
    const ExportController = {
        openProtocolExportModal,
        openExportModal: openProtocolExportModal,
        doPrintOrSavePdf,
        bindEvents: bindExportEvents
    };

    ProtoView.Controllers.Export = ExportController;
    global.ProtoView = ProtoView;

    // 全局兼容函数挂载
    global.openProtocolExportModal = openProtocolExportModal;
    global.openExportMdModal = openProtocolExportModal; // 兼容旧代码
    global.exportProtocolById = openProtocolExportModal; // 让卡片导出直接打开统一导出中心

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bindExportEvents);
    } else {
        bindExportEvents();
    }

})(typeof window !== 'undefined' ? window : this);

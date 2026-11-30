/**
 * ============================================================================
 * YouTube 智能字幕断句翻译器 - 扩展弹出设置面板 (Popup Main Controller)
 * 当前版本: v0.6.2 (独立高级设置页)
 *
 * 【v0.1.0 架构与设计规范统一守则（跨会话协作必读）】：
 * 1. 翻译服务引擎参数折叠规范：当选择大模型服务（DeepSeek、OpenAI、Gemini）时，
 *    API Key、Base URL、模型拉取与测试按钮必须收拢在手风琴折叠卡片 (#ai-config-section) 内，
 *    默认收起，并通过 Badge（已就绪/未配置）与当前模型名显示概览，严禁改回默认完全展开。
 * 2. 标签页切换防抖与稳定视口：切换标签时调用 window.scrollTo({ top: 0, behavior: 'instant' })，
 *    配合 style.css 中的 scrollbar-gutter: stable 与 overflow-y: scroll 彻底根除晃动。
 * 3. 实时响应与去抖同步：persistSettings() 支持防抖与立即写入，实时同步到 chrome.runtime 与本地存储。
 * ============================================================================
 */

import { DEFAULT_SETTINGS, type ExtensionSettings } from '../../types';
import { loadCustomFonts, stripCustomFonts } from '../../utils/storage';
import { safeSendMessage } from '../../utils/runtime-safe';
import {
  ensureCustomFontRegistered,
  findCustomFont,
  fontStackOf,
  type CustomFontPack
} from '../../utils/fonts';
import { GLOSSARY_CATEGORY_LABELS, type GlossaryCategory } from '../../utils/glossary';
import {
  getAllGlossaryPacks,
  getAllScenes,
  loadCustomPacks,
  saveGlossaryPacks,
  saveScenePacks,
  validateGlossaryPack,
  validateScenePack,
  DEFAULT_GLOSSARY_PACKS,
  BUILTIN_GLOSSARY_PACKS,
  BUILTIN_SCENES,
  type CustomPacks,
  type GlossaryPack,
  type ScenePack
} from '../../utils/packs';
import {
  ICON_PREVIEW_OPEN,
  ICON_PREVIEW_CLOSE,
  ICON_REFRESH,
  ICON_HOURGLASS,
  ICON_CHECK,
  ICON_ALERT,
  mountBrandIcons
} from '../../utils/icons';
/**
 * 厂牌与模型清单：**只读引用**，清单只有 utils/models.ts 这一份（任务四）。
 * 弹窗不再自带 PRESET_MODELS 副本 —— 那份副本里的 gpt-4o-mini / gemini-1.5-flash
 * 等型号早已下架，用户点了就 404，而且与设置页的 8 通道对不上。
 */
import {
  PROVIDERS,
  FREE_PROVIDER_ID,
  getProvider,
  findProviderByModelId,
  providerHasModel,
  cachedModelsKey,
  type Provider
} from '../../utils/models';
import { providerIconHtml } from '../../utils/provider-icons';

/* 头部品牌图标：index.html 里是空壳占位（静态 HTML 取不到 TS 常量），
   在模块首帧就补上，不等后面的异步初始化 */
mountBrandIcons();

function hexToRgba(hex: string, opacity: number): string {
  if (!hex || hex === 'transparent' || hex === '#00000000') return 'transparent';
  let c = hex.replace('#', '');
  if (c.length === 3) c = c.split('').map((x) => x + x).join('');
  const num = parseInt(c, 16);
  if (isNaN(num)) return `rgba(15, 23, 42, ${opacity / 100})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${opacity / 100})`;
}

/**
 * 状态文案统一用 DOM 构建，杜绝把接口返回内容拼进 innerHTML
 */
function renderStatus(
  el: HTMLElement | null,
  className: string,
  icon: string,
  text: string,
  detail?: string
) {
  if (!el) return;
  el.className = className;
  el.textContent = '';

  const iconSpan = document.createElement('span');
  iconSpan.style.cssText =
    'display:inline-flex;width:13px;height:13px;margin-right:4px;vertical-align:-1.5px;color:#ffffff;';
  iconSpan.innerHTML = icon;
  el.appendChild(iconSpan);
  el.appendChild(document.createTextNode(text));

  if (detail) {
    el.appendChild(document.createElement('br'));
    const detailEl = document.createElement('span');
    detailEl.style.opacity = '0.85';
    detailEl.textContent = detail;
    el.appendChild(detailEl);
  }
}

// DOM 元素引用
const enabledToggle = document.getElementById('enabled-toggle') as HTMLInputElement;
const targetLangSelect = document.getElementById('target-lang') as HTMLSelectElement;
const serviceSelect = document.getElementById('service-select') as HTMLSelectElement;
/** 已选中厂牌的图标（原生 <option> 放不下 SVG，图标只出现在选中态这一格） */
const serviceIconEl = document.getElementById('service-icon') as HTMLElement | null;

// 场景与推理
const scenarioSelect = document.getElementById('scenario-select') as HTMLSelectElement;
const reasoningSelect = document.getElementById('reasoning-select') as HTMLSelectElement;
const reasoningBadge = document.getElementById('reasoning-badge') as HTMLElement;

const aiConfigSection = document.getElementById('ai-config-section') as HTMLElement;
const aiAccordionHeader = document.getElementById('ai-accordion-header') as HTMLButtonElement | null;
const aiAccordionDesc = document.getElementById('ai-accordion-desc') as HTMLElement | null;
const aiConfigStatusBadge = document.getElementById('ai-config-status-badge') as HTMLElement | null;
const apiKeyInput = document.getElementById('api-key') as HTMLInputElement;
const btnToggleKey = document.getElementById('btn-toggle-key') as HTMLButtonElement;
const apiBaseUrlInput = document.getElementById('api-base-url') as HTMLInputElement;
const modelNameInput = document.getElementById('model-name') as HTMLInputElement;
const modelSelect = document.getElementById('model-select') as HTMLSelectElement;
const btnFetchModels = document.getElementById('btn-fetch-models') as HTMLButtonElement;
const fetchModelsStatus = document.getElementById('fetch-models-status') as HTMLElement;
const btnTestApi = document.getElementById('btn-test-api') as HTMLButtonElement;
const testStatus = document.getElementById('test-status') as HTMLElement;

const autoHideNativeCheck = document.getElementById('auto-hide-native') as HTMLInputElement;
const autoFallbackToggle = document.getElementById('auto-fallback-toggle') as HTMLInputElement;

// 术语库注入开关（v0.2.9：位于「术语与场景」页）
const glossaryEnabledCheck = document.getElementById('glossary-enabled') as HTMLInputElement | null;

// 术语与场景页（v0.2.9）
const sceneListEl = document.getElementById('scene-list') as HTMLElement | null;
const glossaryPackListEl = document.getElementById('glossary-pack-list') as HTMLElement | null;
const sceneActiveBadgeEl = document.getElementById('scene-active-badge') as HTMLElement | null;
const glossaryTotalBadgeEl = document.getElementById('glossary-total-badge') as HTMLElement | null;
const packPreviewEl = document.getElementById('pack-preview') as HTMLElement | null;
const packStatusEl = document.getElementById('pack-status') as HTMLElement | null;
const btnUploadScene = document.getElementById('btn-upload-scene') as HTMLButtonElement | null;
const btnUploadGlossary = document.getElementById('btn-upload-glossary') as HTMLButtonElement | null;
const sceneUploadInput = document.getElementById('scene-upload-input') as HTMLInputElement | null;
const glossaryUploadInput = document.getElementById('glossary-upload-input') as HTMLInputElement | null;

// 可折叠分区（场景 / 术语库，v0.4.2 问题 3）
const sceneSectionEl = document.getElementById('section-scene') as HTMLElement | null;
const sceneSectionToggle = document.getElementById('section-scene-toggle') as HTMLButtonElement | null;
const sceneSectionBody = document.getElementById('section-scene-body') as HTMLElement | null;
const sceneSectionCountEl = document.getElementById('scene-section-count') as HTMLElement | null;
const glossarySectionEl = document.getElementById('section-glossary') as HTMLElement | null;
const glossarySectionToggle = document.getElementById('section-glossary-toggle') as HTMLButtonElement | null;
const glossarySectionBody = document.getElementById('section-glossary-body') as HTMLElement | null;
const glossaryStateEl = document.getElementById('glossary-section-state') as HTMLElement | null;
const glossaryPackCountEl = document.getElementById('glossary-pack-count') as HTMLElement | null;

// 断句参数
const pauseThresholdRange = document.getElementById('pause-threshold') as HTMLInputElement;
const pauseThresholdVal = document.getElementById('pause-threshold-val') as HTMLElement;
const maxWordsRange = document.getElementById('max-words') as HTMLInputElement;
const maxWordsVal = document.getElementById('max-words-val') as HTMLElement;
const maxCharsRange = document.getElementById('max-chars') as HTMLInputElement;
const maxCharsVal = document.getElementById('max-chars-val') as HTMLElement;
const maxDurationRange = document.getElementById('max-duration') as HTMLInputElement;
const maxDurationVal = document.getElementById('max-duration-val') as HTMLElement;
const segmentationLanguageSelect = document.getElementById('segmentation-language') as HTMLSelectElement;
const mergeFragmentsCheck = document.getElementById('merge-fragments') as HTMLInputElement;
const autoPunctuationCheck = document.getElementById('auto-punctuation') as HTMLInputElement;

// 样式排版与颜色
const displayModeSelect = document.getElementById('display-mode') as HTMLSelectElement;
const layoutOrderSelect = document.getElementById('layout-order') as HTMLSelectElement;
const transColorInput = document.getElementById('trans-color-input') as HTMLInputElement;
const origColorInput = document.getElementById('orig-color-input') as HTMLInputElement;
const bgColorInput = document.getElementById('bg-color-input') as HTMLInputElement;
const aiColorInput = document.getElementById('ai-color-input') as HTMLInputElement;
const fontSizeRange = document.getElementById('font-size') as HTMLInputElement;
const fontSizeVal = document.getElementById('font-size-val') as HTMLElement;
const bgOpacityRange = document.getElementById('bg-opacity') as HTMLInputElement;
const bgOpacityVal = document.getElementById('bg-opacity-val') as HTMLElement;
/* v0.5.5：播放器内快捷面板高度（0 = 自适应） */
const quickPanelHeightRange = document.getElementById('quick-panel-height') as HTMLInputElement | null;
const quickPanelHeightVal = document.getElementById('quick-panel-height-val') as HTMLElement | null;

// 预览元素
const previewBox = document.getElementById('preview-box') as HTMLElement;
const previewOrig = document.getElementById('preview-orig') as HTMLElement;
const previewTrans = document.getElementById('preview-trans') as HTMLElement;
const previewAi = document.getElementById('preview-ai') as HTMLElement;

const networkAlert = document.getElementById('network-alert') as HTMLElement;
const networkAlertText = document.getElementById('network-alert-text') as HTMLElement;

let currentSettings: ExtensionSettings = { ...DEFAULT_SETTINGS };
/** 仅在 GET_SETTINGS 成功回包后置 true，防止读取失败时把默认值全量写回覆盖真实配置 */
let settingsLoaded = false;
/** 仅用于实时预览渲染字体，不参与 currentSettings 写盘 */
let localCustomFonts: CustomFontPack[] = [];

// 初始化
document.addEventListener('DOMContentLoaded', async () => {
  setupTabs();

  // v0.4.0：跳转高级设置页
  document.getElementById('btn-open-options')?.addEventListener('click', () => {
    void chrome.runtime.openOptionsPage();
  });
  setupSmoothSwitchers();
  /* 服务下拉由 PROVIDERS 动态填充（8 通道），必须早于 populateForm 设值 */
  renderServiceOptions();
  await Promise.all([
    loadSettings(),
    loadCustomFonts().then((fonts) => {
      localCustomFonts = fonts;
    }).catch(() => {})
  ]);
  bindEvents();
  await initPacksUI();
  bindPackSectionEvents();
  await loadPackSectionState();
  updatePreview();
  checkTranslationConnectivity();
});

/**
 * 检测当前网络是否支持 Google 翻译
 */
function checkTranslationConnectivity() {
  if (!settingsLoaded) return;
  if (currentSettings.service === 'google') {
    safeSendMessage<{ canConnect?: boolean }>({ type: 'CHECK_GOOGLE_TRANSLATE_CONNECTION' }, (r) => {
      const res = r.ok ? r.response : null;
      if (res && res.canConnect === false) {
        if (networkAlert) {
          networkAlert.classList.remove('hidden');
          if (networkAlertText) {
            networkAlertText.textContent = '当前网络无法直连 Google 免费翻译接口，建议开启科学代理，或在「翻译服务引擎」里切换为任一 AI 厂牌通道（共 7 家，Key 各记各的）。';
          }
        }
      } else {
        if (networkAlert) {
          networkAlert.classList.add('hidden');
        }
      }
    });
  } else {
    if (networkAlert) {
      networkAlert.classList.add('hidden');
    }
  }
}

/**
 * 标签页切换逻辑 (带弹性吸附滑块)
 */
function setupTabs() {
  const tabsContainer = document.getElementById('main-tabs') as HTMLElement | null;
  const tabBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.tab-btn'));
  const tabContents = document.querySelectorAll('.tab-content');

  /** 激活指定页签（同时同步 aria 状态与滑块位置） */
  const activate = (index: number, moveFocus = false) => {
    const btn = tabBtns[index];
    if (!btn) return;

    tabBtns.forEach((b, i) => {
      const on = i === index;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });

    tabContents.forEach((c) => c.classList.remove('active'));
    if (tabsContainer) {
      tabsContainer.style.setProperty('--tab-active-index', String(index));
    }
    const tabId = btn.getAttribute('data-tab');
    const targetContent = document.getElementById(`tab-${tabId}`);
    if (targetContent) {
      targetContent.classList.add('active');
    }
    if (moveFocus) btn.focus();
  // 切换标签页时重置真实滚动容器位置到顶部（html/body 是 overflow:hidden，滚动发生在 .popup-container）
    const scroller = document.querySelector('.popup-container') as HTMLElement | null;
    if (scroller) {
      scroller.scrollTo({ top: 0, behavior: 'instant' });
    } else {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  };

  tabBtns.forEach((btn, index) => {
    btn.addEventListener('click', () => activate(index));
  });

  // v0.3.0：tablist 键盘导航（← → ↑ ↓ / Home / End），符合 ARIA APG
  tabsContainer?.addEventListener('keydown', (e: KeyboardEvent) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(e.key)) return;

    const current = tabBtns.findIndex((b) => b.classList.contains('active'));
    let next = current < 0 ? 0 : current;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      next = (current - 1 + tabBtns.length) % tabBtns.length;
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      next = (current + 1) % tabBtns.length;
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = tabBtns.length - 1;
    }
    e.preventDefault();
    activate(next, true);
  });
}

/**
 * 设置平滑选项切换器 (Smooth Option Switcher)
 */
function setupSmoothSwitchers() {
  const switchers = document.querySelectorAll('.smooth-switcher');
  switchers.forEach((switcher) => {
    const targetId = switcher.getAttribute('data-target');
    const items = switcher.querySelectorAll('.switcher-item');
    const count = switcher.getAttribute('data-count') || String(items.length);
    (switcher as HTMLElement).style.setProperty('--count', count);

    items.forEach((item, index) => {
      item.addEventListener('click', () => {
        items.forEach((it) => {
          it.classList.remove('active');
          it.setAttribute('aria-pressed', 'false');
        });
        item.classList.add('active');
        item.setAttribute('aria-pressed', 'true');
        (switcher as HTMLElement).style.setProperty('--active-index', String(index));

        if (targetId) {
          const targetSelect = document.getElementById(targetId) as HTMLSelectElement | null;
          const val = item.getAttribute('data-value');
          if (targetSelect && val) {
            targetSelect.value = val;
            targetSelect.dispatchEvent(new Event('change'));
          }
        }
      });
    });
  });
}

/**
 * 根据 select 当前值同步平滑切换器的滑块位置
 */
function syncSmoothSwitchers() {
  const switchers = document.querySelectorAll('.smooth-switcher');
  switchers.forEach((switcher) => {
    const targetId = switcher.getAttribute('data-target');
    if (!targetId) return;
    const targetSelect = document.getElementById(targetId) as HTMLSelectElement | null;
    if (!targetSelect) return;
    const currentVal = targetSelect.value;
    const items = Array.from(switcher.querySelectorAll('.switcher-item'));
    const count = switcher.getAttribute('data-count') || String(items.length);
    (switcher as HTMLElement).style.setProperty('--count', count);

    const matchedIndex = items.findIndex((it) => it.getAttribute('data-value') === currentVal);
    if (matchedIndex !== -1) {
      items.forEach((it, i) => {
        const on = i === matchedIndex;
        it.classList.toggle('active', on);
        it.setAttribute('aria-pressed', String(on));
      });
      (switcher as HTMLElement).style.setProperty('--active-index', String(matchedIndex));
    }
  });
}

/**
 * 从 Background 或 Storage 加载设置
 */
async function loadSettings() {
  return new Promise<void>((resolve) => {
    safeSendMessage<{ success?: boolean; settings?: ExtensionSettings }>({ type: 'GET_SETTINGS' }, (r) => {
      const res = r.ok ? r.response : null;
      if (!r.ok || !res || !res.success || !res.settings) {
        settingsLoaded = false;
        console.warn('[Popup] 读取设置失败:', r.ok ? '后台返回异常' : r.message);
        if (networkAlert && networkAlertText) {
          networkAlert.classList.remove('hidden');
          networkAlertText.textContent =
            '读取本地设置失败，当前仅显示默认值（已禁止自动覆写原配置），请刷新后重试。';
        }
      } else {
        settingsLoaded = true;
        currentSettings = { ...DEFAULT_SETTINGS, ...res.settings };
        // GET_SETTINGS 已剥离 customFonts，清理合并后回填的 []，防止后续 SAVE_SETTINGS 覆盖本地字体库
        delete currentSettings.customFonts;
      }
      populateForm();
      resolve();
    });
  });
}

/* ══════════════════════════ 厂牌（8 通道）与按厂牌的 Key / 端点 ══════════════════════════
 * 口径与设置页完全同源：清单来自 utils/models.ts#PROVIDERS，本文件不留第二份副本。
 * 关键点：service 只是**协议出口**（google / gemini / openai / deepseek），claude / qwen /
 * kimi / zhipu 的 service 都是 'openai'，所以「现在是哪一家」只能靠 providerId 说清。
 * 设置里能被请求层读到的 apiKey / apiBaseUrl 只有一个，切厂牌时必须一次性换成目标厂牌
 * 自己的那一份（providerKeys / providerBaseUrls），否则会「拿 A 家的 Key 请求 B 家的端点」→ 401。
 */

/** 免 Key 通道（PROVIDERS 里的 google-free） */
function freeProvider(): Provider {
  return getProvider(FREE_PROVIDER_ID) || (PROVIDERS[PROVIDERS.length - 1] as Provider);
}

/** 下拉当前选中的厂牌（option 的 value 就是 provider.id） */
function activeProvider(): Provider {
  return getProvider(serviceSelect.value) || freeProvider();
}

/**
 * 由设置反推「该显示哪个厂牌」：
 * providerId 有效且与 service 对得上 → 用它；否则按 modelName 反查；再否则按 service 落位。
 * 老数据只有 service（没有 providerId）时靠后两步兜住，不会把 claude 显示成 openai。
 */
function resolvedProviderId(): string {
  if (currentSettings.service === 'google') return FREE_PROVIDER_ID;

  const direct = getProvider(currentSettings.providerId);
  if (direct && direct.service === currentSettings.service) return direct.id;

  const byModel = findProviderByModelId(currentSettings.modelName);
  if (byModel && byModel.service === currentSettings.service) return byModel.id;

  const byService = PROVIDERS.find((p) => p.service === currentSettings.service);
  return (byService || freeProvider()).id;
}

/** 该厂牌自己存的那把 Key（不是「当前生效」的那把） */
function providerKeyOf(provider: Provider): string {
  return (currentSettings.providerKeys || {})[provider.id] || '';
}

/** 该厂牌被单独覆盖过的端点（空串 = 没覆盖，用厂牌声明的官方端点） */
function providerBaseOverride(provider: Provider): string {
  return (currentSettings.providerBaseUrls || {})[provider.id] || '';
}

/** 实际生效的端点：用户覆盖值优先，其次厂牌声明的官方端点（'' = 走官方 SDK 自带路径） */
function providerBase(provider: Provider): string {
  return providerBaseOverride(provider) || provider.defaultBaseUrl;
}

/**
 * 写盘时用的 providerId。停在 Google 免费通道时保留「上次用的那个厂牌」，
 * 不把 providerId 改成 google-free —— 设置页靠它决定展开哪一组厂牌面板。
 */
function providerIdForPersist(): string {
  const provider = activeProvider();
  if (provider.service !== 'google') return provider.id;
  const previous = getProvider(currentSettings.providerId);
  return previous && previous.service !== 'google' ? previous.id : FREE_PROVIDER_ID;
}

/** 服务下拉：首项 Google 免费翻译，其后按 PROVIDERS 声明顺序的 7 个厂牌 */
function renderServiceOptions(): void {
  if (!serviceSelect) return;
  const free = freeProvider();
  const ordered = [free, ...PROVIDERS.filter((p) => p.id !== free.id)];

  serviceSelect.innerHTML = '';
  for (const provider of ordered) {
    const option = document.createElement('option');
    option.value = provider.id;
    option.textContent = provider.service === 'google'
      ? `${provider.name} (无需 Key，免配置)`
      : `${provider.name} API`;
    serviceSelect.appendChild(option);
  }
}

/** 选中态厂牌图标（providerIconHtml 是静态图标数据，不含用户输入） */
function syncServiceIcon(): void {
  if (!serviceIconEl) return;
  const provider = activeProvider();
  serviceIconEl.innerHTML = providerIconHtml(provider.iconKey, provider.name);
  serviceIconEl.title = provider.name;
}

/** 一个模型下拉条目（与设置页 ModelRow 同形状的展示子集） */
type ModelChoice = { id: string; name?: string; note?: string };

/**
 * 某厂牌要显示的模型 —— **只有真正可用的**（v0.4.2 问题 2）。
 *
 * 数据源只有两样：
 *   1. `cached_models_<providerId>`：用户点「获取模型列表」拉到的在线列表；
 *   2. 当前已选中的那个型号：必须保留一行，否则 <select> 显示不出当前值。
 *
 * `PROVIDERS[].models`（参考清单）**不再补位** —— 那正是「选了 OpenAI、端点指向中转站，
 * 下拉里却混着 gpt-* 预置型号」的来源。清单仍留在 utils/models.ts 里服务默认值与归属判断。
 * 两者都为空时，由 renderModelOptions 追加一行禁用提示，引导用户去拉取。
 */
function buildModelChoices(online: ModelChoice[], currentModel: string): ModelChoice[] {
  const out: ModelChoice[] = [];
  const seen = new Set<string>();

  const current = (currentModel || '').trim();
  if (current) {
    seen.add(current);
    out.push({ id: current, name: `当前设置：${current}` });
  }

  for (const item of online) {
    if (!item || typeof item.id !== 'string' || !item.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push({ id: item.id, name: item.name, note: item.note });
  }
  return out;
}

/**
 * 渲染模型下拉选项
 */
function renderModelOptions(online: ModelChoice[], selectedModel?: string) {
  if (!modelSelect) return;
  modelSelect.innerHTML = '';

  const currentVal = (selectedModel !== undefined ? selectedModel : modelNameInput.value).trim();
  const choices = buildModelChoices(online, currentVal);

  for (const m of choices) {
    const opt = document.createElement('option');
    opt.value = m.id;
    const label = m.name && m.name !== m.id ? m.name : m.id;
    opt.textContent = m.note ? `${label} · ${m.note}` : label;
    if (m.id === currentVal) opt.selected = true;
    modelSelect.appendChild(opt);
  }

  if (online.length === 0) {
    /* 没拉过（或拉到的是空数组）：给一行**禁用提示**，不是型号行。
       用户按提示点右侧「获取模型列表」之后，这一行会被真实列表替换。 */
    const hint = document.createElement('option');
    hint.value = '';
    hint.disabled = true;
    hint.textContent = '点右侧「获取模型列表」拉取可用模型';
    if (choices.length === 0) hint.selected = true;
    modelSelect.appendChild(hint);
  } else {
    /* 有真实列表时才给「手填」入口：没列表时它只会让人以为还有别的型号可选 */
    const manualOpt = document.createElement('option');
    manualOpt.value = '__custom__';
    manualOpt.textContent = '手动输入其它自定义模型...';
    modelSelect.appendChild(manualOpt);
  }
}

/**
 * 加载当前厂牌的模型选项：先看 `cached_models_<providerId>`，
 * 没有再退回改造前弹窗按 service 存的旧键 `cached_models_<service>`
 * （否则老用户升级后白丢一次已经拉到的列表）。
 */
function loadModelOptionsForCurrentProvider(selectedModel?: string) {
  const provider = activeProvider();
  if (!provider || provider.service === 'google') return;

  const ownKey = cachedModelsKey(provider.id);
  const legacyKey = cachedModelsKey(provider.service);

  chrome.storage.local.get([ownKey, legacyKey], (result) => {
    // 读取是异步的：期间用户可能又切了厂牌，别把别人的列表画到这一家头上
    if (activeProvider().id !== provider.id) return;

    const own = result?.[ownKey];
    const legacy = result?.[legacyKey];
    const online: ModelChoice[] = Array.isArray(own) && own.length > 0
      ? own
      : Array.isArray(legacy) && legacy.length > 0
        ? legacy
        : [];

    renderModelOptions(online, selectedModel);
  });
}

/**
 * 将配置填入表单控件
 */
function populateForm() {
  enabledToggle.checked = currentSettings.enabled;
  targetLangSelect.value = currentSettings.targetLang;

  /* 服务下拉的 value 是厂牌 id（与设置页同一口径），首项为 Google 免费通道 */
  const provider = getProvider(resolvedProviderId()) || freeProvider();
  const isFree = provider.service === 'google';
  serviceSelect.value = provider.id;
  syncServiceIcon();

  scenarioSelect.value = currentSettings.scenario || 'vtuber';

  reasoningSelect.value = currentSettings.reasoningEffort || 'low';
  updateReasoningBadge();

  /* Key / 端点各取**当前厂牌自己**的那一格（不是别家上次留下的） */
  apiKeyInput.value = isFree ? currentSettings.apiKey || '' : providerKeyOf(provider);
  apiBaseUrlInput.value = isFree ? currentSettings.apiBaseUrl || '' : providerBase(provider);
  modelNameInput.value = currentSettings.modelName || '';
  loadModelOptionsForCurrentProvider(currentSettings.modelName || '');
  autoHideNativeCheck.checked = currentSettings.autoHideNativeSubtitles;
  if (autoFallbackToggle) {
    autoFallbackToggle.checked = currentSettings.autoFallbackToGoogle !== false;
  }

  if (glossaryEnabledCheck) {
    glossaryEnabledCheck.checked = currentSettings.glossaryEnabled !== false;
  }
  if (sceneListEl) {
    renderSceneList();
    renderGlossaryPackList();
  }

  pauseThresholdRange.value = String(currentSettings.pauseThreshold);
  pauseThresholdVal.textContent = `${currentSettings.pauseThreshold} ms`;

  maxWordsRange.value = String(currentSettings.maxWordsPerSentence);
  maxWordsVal.textContent = `${currentSettings.maxWordsPerSentence} 词`;

  if (maxCharsRange) {
    maxCharsRange.value = String(currentSettings.maxCharsPerSentence ?? 28);
    maxCharsVal.textContent = `${currentSettings.maxCharsPerSentence ?? 28} 字`;
  }

  if (maxDurationRange) {
    const dur = currentSettings.maxDurationMs ?? 6500;
    maxDurationRange.value = String(dur);
    maxDurationVal.textContent = `${(dur / 1000).toFixed(1)} 秒`;
  }

  if (segmentationLanguageSelect) {
    segmentationLanguageSelect.value = currentSettings.segmentationLanguage || 'auto';
  }

  if (mergeFragmentsCheck) {
    mergeFragmentsCheck.checked = currentSettings.mergeShortFragments !== false;
  }

  autoPunctuationCheck.checked = currentSettings.autoPunctuation;

  displayModeSelect.value = currentSettings.displayMode;
  layoutOrderSelect.value = currentSettings.layoutOrder;

  transColorInput.value = currentSettings.transColor || '#38bdf8';
  origColorInput.value = currentSettings.origColor || '#e2e8f0';
  /* 透明预设（#00000000）input 存不下，回填时用 #000000 占位；真正的值留在 currentSettings 里，
     由 persistSettings 的特判写回（见该函数 bgColor 一行）。 */
  bgColorInput.value = currentSettings.bgColor === '#00000000'
    ? '#000000'
    : (currentSettings.bgColor || '#0f172a');
  if (aiColorInput) aiColorInput.value = currentSettings.aiIconColor || '#fbbf24';

  fontSizeRange.value = String(currentSettings.fontSize);
  fontSizeVal.textContent = `${currentSettings.fontSize} px`;

  bgOpacityRange.value = String(currentSettings.bgOpacity);
  bgOpacityVal.textContent = `${currentSettings.bgOpacity}%`;

  if (quickPanelHeightRange && quickPanelHeightVal) {
    const h = currentSettings.quickPanelHeight ?? 0;
    quickPanelHeightRange.value = String(h);
    quickPanelHeightVal.textContent = formatQuickPanelHeight(h);
  }

  toggleAiSectionVisibility();
  syncSmoothSwitchers();
  updateColorDotActiveStates();
}

/**
 * 更新颜色预设圆点的高亮选中态
 */
function updateColorDotActiveStates() {
  const dots = document.querySelectorAll('.color-preset-dot');
  dots.forEach((dot) => {
    const targetType = dot.parentElement?.getAttribute('data-target');
    const color = dot.getAttribute('data-color')?.toLowerCase();
    if (!targetType || !color) return;

    let currentColor = '';
    if (targetType === 'transColor') currentColor = currentSettings.transColor.toLowerCase();
    else if (targetType === 'origColor') currentColor = currentSettings.origColor.toLowerCase();
    else if (targetType === 'bgColor') currentColor = currentSettings.bgColor.toLowerCase();
    else if (targetType === 'aiIconColor') currentColor = (currentSettings.aiIconColor || '#fbbf24').toLowerCase();

    if (currentColor === color) {
      dot.classList.add('active');
    } else {
      dot.classList.remove('active');
    }
  });
}

function updateReasoningBadge() {
  if (!reasoningBadge) return;
  const val = reasoningSelect.value;
  if (val === 'high') {
    reasoningBadge.textContent = '深度推理';
    reasoningBadge.className = 'badge badge-accent';
  } else if (val === 'low') {
    reasoningBadge.textContent = '轻度推理';
    reasoningBadge.className = 'badge';
  } else {
    reasoningBadge.textContent = '极速模式';
    reasoningBadge.className = 'badge';
  }
}

/**
 * 切换 AI 配置选项卡显示与隐藏
 */
function toggleAiSectionVisibility() {
  const provider = activeProvider();
  if (provider.service === 'google') {
    aiConfigSection.classList.add('hidden');
    aiAccordionHeader?.setAttribute('aria-expanded', 'false');
    return;
  }

  aiConfigSection.classList.remove('hidden');
  aiAccordionHeader?.setAttribute('aria-expanded', String(aiConfigSection.classList.contains('expanded')));
  apiBaseUrlInput.placeholder = provider.defaultBaseUrl || '（Gemini 使用官方 SDK 端点）';
  /* 占位符不再拿预置型号当例子（预置型号已退出界面，见 docs/PROVIDER-MODELS.md） */
  modelNameInput.placeholder = '点「获取模型列表」拉取，或手填服务商支持的 model id';
  updateAiAccordionState();
}

/**
 * 切厂牌：一次性换掉 providerId / service / modelName / apiKey / apiBaseUrl 五样。
 * Key 与端点分别取**目标厂牌自己**的 providerKeys / providerBaseUrls 那一格，
 * 三处输入框随之刷新 —— 否则从 DeepSeek 切到 Claude 会带着 DeepSeek 的 Key 去请求
 * anthropic 端点，直接 401。
 *
 * 模型选择（v0.4.2 问题 1）：切走前先把旧厂牌当前选的型号记进 providerModelSelections，
 * 切到新厂牌时按「该厂牌上次选的 → 当前型号本就属于它 → 厂牌默认模型」三级取值。
 * 这样「DeepSeek 选 deepseek-v4-pro → 切 Claude → 切回 DeepSeek」不会掉回 flash。
 */
function applyProviderSelection(persist = true): void {
  const provider = activeProvider();

  if (provider.service === 'google') {
    toggleAiSectionVisibility();
    syncServiceIcon();
    if (persist) persistSettings(true);
    return;
  }

  /* ① 切走前留底：旧厂牌 + 它当时用的型号（空型号不记，免得覆盖已有的记忆） */
  const previousId = currentSettings.providerId || resolvedProviderId();
  const previousModel = (currentSettings.modelName || '').trim();
  const selections = { ...(currentSettings.providerModelSelections || {}) };
  if (previousId && previousModel && previousId !== provider.id) selections[previousId] = previousModel;

  /* ② 三级取值：上次选的（可能已不在清单里，手填 id 也要能恢复）→ 本次属于该厂牌 → 默认 */
  const remembered = (selections[provider.id] || '').trim();
  const keepModel = Boolean(currentSettings.modelName)
    && providerHasModel(provider.id, currentSettings.modelName || '');
  const nextModel = remembered || (keepModel ? currentSettings.modelName || '' : (provider.models[0]?.id || ''));
  if (nextModel) selections[provider.id] = nextModel;

  currentSettings.modelName = nextModel;
  currentSettings.providerModelSelections = selections;
  apiKeyInput.value = providerKeyOf(provider);
  apiBaseUrlInput.value = providerBase(provider);
  modelNameInput.value = nextModel;

  toggleAiSectionVisibility();
  syncServiceIcon();
  loadModelOptionsForCurrentProvider(nextModel);
  updateAiAccordionState();

  if (persist) persistSettings(true);
}

/**
 * 【v0.1.0 改动注释：动态刷新 AI 配置手风琴卡片状态徽标与描述】
 * 当折叠收起时，用户无需点开卡片即可快速获知当前引擎参数状态：
 * 1. 是否已填入 API Key（徽标显示「已就绪」/「未配置」）；
 * 2. 当前生效的目标模型名称（如「当前模型: gemini-3.5-flash-lite」）。
 */
function updateAiAccordionState() {
  if (activeProvider().service === 'google') return;

  const hasKey = !!apiKeyInput.value.trim();
  const model = modelNameInput.value.trim();

  if (aiConfigStatusBadge) {
    if (hasKey) {
      aiConfigStatusBadge.textContent = '已就绪';
      aiConfigStatusBadge.className = 'badge badge-accent';
    } else {
      aiConfigStatusBadge.textContent = '未配置';
      aiConfigStatusBadge.className = 'badge';
    }
  }

  if (aiAccordionDesc) {
    if (model) {
      aiAccordionDesc.textContent = `当前模型: ${model}`;
    } else {
      aiAccordionDesc.textContent = '点击展开配置 Key 与模型参数';
    }
  }
}

/**
 * 实时同步保存配置
 */
let saveTimer: any = null;
let savePending = false;

function sendSettingsSave() {
  savePending = false;
  if (!settingsLoaded) return;
  safeSendMessage({
    type: 'SAVE_SETTINGS',
    payload: stripCustomFonts(currentSettings)
  });
}

/**
 * popup 关闭/切后台时立即落盘，避免 250ms 防抖窗口内的最后一次输入丢失
 */
function flushPendingSettingsSave() {
  if (!savePending) return;
  clearTimeout(saveTimer);
  sendSettingsSave();
}

function persistSettings(immediate = false) {
  /* 厂牌维度的 Key / 端点：先把当前输入写回**当前厂牌**自己那一格，
     再整份下发（不是 patch）—— 别家的 Key 原样带出，不会被清空。 */
  const active = activeProvider();
  const isFree = active.service === 'google';
  const providerKeys = { ...(currentSettings.providerKeys || {}) };
  const providerBaseUrls = { ...(currentSettings.providerBaseUrls || {}) };
  const typedKey = apiKeyInput.value.trim();
  const typedBase = apiBaseUrlInput.value.trim();
  const typedModel = modelNameInput.value.trim();

  if (!isFree) {
    if (typedKey) providerKeys[active.id] = typedKey;
    else delete providerKeys[active.id];

    if (typedBase) providerBaseUrls[active.id] = typedBase;
    else delete providerBaseUrls[active.id];
  }

  /* 手选 / 手填的型号也要记进「按厂牌记忆」：下次切回来看到的是最新选择，不是旧值。
     Google 免费通道没有模型概念，不参与记录。 */
  const providerModelSelections = { ...(currentSettings.providerModelSelections || {}) };
  if (!isFree && typedModel) providerModelSelections[active.id] = typedModel;

  currentSettings = {
    ...currentSettings,
    enabled: enabledToggle.checked,
    targetLang: targetLangSelect.value,
    service: active.service,
    /* 厂牌 id 与 service 一起写：claude / qwen / kimi / zhipu 的 service 都是 'openai'，
       只有 providerId 能说清「现在用的是哪一家的端点与 Key」 */
    providerId: providerIdForPersist(),
    providerKeys,
    providerBaseUrls,
    providerModelSelections,
    scenario: (scenarioSelect.value || currentSettings.scenario || 'vtuber') as any,
    reasoningEffort: reasoningSelect.value as any,
    /* 请求层只读 apiKey / apiBaseUrl：停在大模型通道时就是当前厂牌自己那份；
       停在 Google 免费通道时保持原值（Key 输入框此时是隐藏的，不参与读写） */
    apiKey: isFree ? currentSettings.apiKey || '' : typedKey,
    apiBaseUrl: isFree ? currentSettings.apiBaseUrl || '' : (typedBase || active.defaultBaseUrl),
    modelName: typedModel,
    autoHideNativeSubtitles: autoHideNativeCheck.checked,
    autoFallbackToGoogle: autoFallbackToggle ? autoFallbackToggle.checked : true,
    glossaryEnabled: glossaryEnabledCheck ? glossaryEnabledCheck.checked : true,
    glossaryPacks: Array.isArray(currentSettings.glossaryPacks)
      ? currentSettings.glossaryPacks
      : ['vtuber-hololive'],
    pauseThreshold: parseInt(pauseThresholdRange.value, 10),
    maxWordsPerSentence: parseInt(maxWordsRange.value, 10),
    minWordsPerSentence: currentSettings.minWordsPerSentence,
    maxDurationMs: maxDurationRange ? parseInt(maxDurationRange.value, 10) : currentSettings.maxDurationMs,
    autoPunctuation: autoPunctuationCheck.checked,
    segmentationLanguage: segmentationLanguageSelect
      ? (segmentationLanguageSelect.value as any)
      : currentSettings.segmentationLanguage || 'auto',
    maxCharsPerSentence: maxCharsRange ? parseInt(maxCharsRange.value, 10) : currentSettings.maxCharsPerSentence ?? 28,
    mergeShortFragments: mergeFragmentsCheck ? mergeFragmentsCheck.checked : true,
    displayMode: displayModeSelect.value as any,
    layoutOrder: layoutOrderSelect.value as any,
    transColor: transColorInput.value,
    origColor: origColorInput.value,
    bgColor: currentSettings.bgColor,
    aiIconColor: aiColorInput ? aiColorInput.value : currentSettings.aiIconColor || '#fbbf24',
    fontSize: parseInt(fontSizeRange.value, 10),
    bgOpacity: parseInt(bgOpacityRange.value, 10),
    quickPanelHeight: quickPanelHeightRange
      ? parseInt(quickPanelHeightRange.value, 10) || 0
      : currentSettings.quickPanelHeight ?? 0,
    offsetY: currentSettings.offsetY,
    syncOffsetMs: currentSettings.syncOffsetMs || 0
  };

  updateReasoningBadge();
  updateAiAccordionState();
  updatePreview();

  if (!settingsLoaded) return;

  if (immediate) {
    clearTimeout(saveTimer);
    sendSettingsSave();
  } else {
    clearTimeout(saveTimer);
    savePending = true;
    saveTimer = setTimeout(sendSettingsSave, 250);
  }
}

window.addEventListener('pagehide', flushPendingSettingsSave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushPendingSettingsSave();
  }
});

/** v0.5.5：快捷面板高度徽标文案。0 是「自适应」，不显示成「0 px」 */
function formatQuickPanelHeight(px: number): string {
  return px > 0 ? `${px} px` : '自适应';
}

/**
 * 绑定所有控件事件
 */
function bindEvents() {
  enabledToggle.addEventListener('change', () => persistSettings(true));
  targetLangSelect.addEventListener('change', () => persistSettings(true));
  if (autoFallbackToggle) {
    autoFallbackToggle.addEventListener('change', () => persistSettings(true));
  }

  // 术语库注入开关（v0.2.9）
  if (glossaryEnabledCheck) {
    glossaryEnabledCheck.addEventListener('change', () => {
      persistSettings(true);
      /* 折叠态摘要里的「注入开 / 注入关」要跟着变 */
      renderGlossaryPackList();
    });
  }

  // 术语与场景页（v0.2.9）
  if (btnUploadScene && sceneUploadInput) {
    btnUploadScene.addEventListener('click', () => sceneUploadInput.click());
  }
  if (btnUploadGlossary && glossaryUploadInput) {
    btnUploadGlossary.addEventListener('click', () => glossaryUploadInput.click());
  }
  if (sceneUploadInput) {
    sceneUploadInput.addEventListener('change', () => handleSceneUpload(sceneUploadInput));
  }
  if (glossaryUploadInput) {
    glossaryUploadInput.addEventListener('change', () => handleGlossaryUpload(glossaryUploadInput));
  }

  scenarioSelect.addEventListener('change', () => persistSettings(true));
  reasoningSelect.addEventListener('change', () => persistSettings(true));

  serviceSelect.addEventListener('change', () => {
    if (fetchModelsStatus) {
      fetchModelsStatus.textContent = '';
      fetchModelsStatus.className = 'sub-status-msg';
    }
    /* 切厂牌 = providerId / service / modelName / apiKey / apiBaseUrl 一次性换掉并落盘 */
    applyProviderSelection();
    checkTranslationConnectivity();
  });

  if (aiAccordionHeader) {
    aiAccordionHeader.addEventListener('click', (e) => {
      e.preventDefault();
      const expanded = aiConfigSection.classList.toggle('expanded');
      aiAccordionHeader.setAttribute('aria-expanded', String(expanded));
    });
  }

  apiKeyInput.addEventListener('input', () => persistSettings());
  apiBaseUrlInput.addEventListener('input', () => persistSettings());

  if (modelSelect) {
    modelSelect.addEventListener('change', () => {
      const val = modelSelect.value;
      if (val === '__custom__') {
        modelNameInput.focus();
        modelNameInput.select();
      } else if (val) {
        modelNameInput.value = val;
        persistSettings(true);
      }
    });
  }

  modelNameInput.addEventListener('input', () => {
    const val = modelNameInput.value.trim();
    let found = false;
    for (let i = 0; i < modelSelect.options.length; i++) {
      if (modelSelect.options[i].value === val) {
        modelSelect.selectedIndex = i;
        found = true;
        break;
      }
    }
    if (!found) {
      /* 手填了一个不在列表里的 id：有「手动输入」入口就指向它，没列表时（只有禁用提示行）
         就留空 —— 不要硬塞一个不存在的 value。 */
      const hasCustom = Array.from(modelSelect.options).some((opt) => opt.value === '__custom__');
      modelSelect.value = hasCustom ? '__custom__' : '';
    }
    persistSettings();
  });

  if (btnFetchModels) {
    btnFetchModels.addEventListener('click', () => fetchModelsFromApi());
  }

  autoHideNativeCheck.addEventListener('change', () => persistSettings(true));

  // 断句
  pauseThresholdRange.addEventListener('input', () => {
    pauseThresholdVal.textContent = `${pauseThresholdRange.value} ms`;
    persistSettings();
  });

  maxWordsRange.addEventListener('input', () => {
    maxWordsVal.textContent = `${maxWordsRange.value} 词`;
    persistSettings();
  });

  if (maxCharsRange) {
    maxCharsRange.addEventListener('input', () => {
      maxCharsVal.textContent = `${maxCharsRange.value} 字`;
      persistSettings();
    });
  }

  if (maxDurationRange) {
    maxDurationRange.addEventListener('input', () => {
      maxDurationVal.textContent = `${(parseInt(maxDurationRange.value, 10) / 1000).toFixed(1)} 秒`;
      persistSettings();
    });
  }

  if (segmentationLanguageSelect) {
    segmentationLanguageSelect.addEventListener('change', () => persistSettings(true));
  }

  if (mergeFragmentsCheck) {
    mergeFragmentsCheck.addEventListener('change', () => persistSettings(true));
  }

  autoPunctuationCheck.addEventListener('change', () => persistSettings(true));

  // 样式与颜色
  displayModeSelect.addEventListener('change', () => persistSettings(true));
  layoutOrderSelect.addEventListener('change', () => persistSettings(true));

  transColorInput.addEventListener('input', () => persistSettings());
  origColorInput.addEventListener('input', () => persistSettings());
  /* 拖取色器 = 明确要一个具体颜色：先把真相源改成它，再走 persistSettings（该函数直接读
     currentSettings.bgColor）。这样「透明 → 拖一下变具体色 → 再点透明」来回切换都不丢。
     拖完要刷新色块选中态 —— 否则棋盘格还亮着，界面显示「透明已选」而实际存的是具体色。 */
  bgColorInput.addEventListener('input', () => {
    currentSettings.bgColor = bgColorInput.value;
    persistSettings();
    updateColorDotActiveStates();
  });
  aiColorInput?.addEventListener('input', () => persistSettings());

  // 快捷色块点击与键盘触发（Enter / Space）
  const colorPresetDots = document.querySelectorAll('.color-preset-dot');
  colorPresetDots.forEach((dot) => {
    const activateDot = () => {
      const targetType = dot.parentElement?.getAttribute('data-target');
      const color = dot.getAttribute('data-color');
      if (!targetType || !color) return;

      if (targetType === 'transColor') {
        transColorInput.value = color;
        persistSettings(true);
      } else if (targetType === 'origColor') {
        origColorInput.value = color;
        persistSettings(true);
      } else if (targetType === 'bgColor') {
        /* 透明预设（#00000000）写不进 <input type="color">，所以透明时**故意不动 input**：
           它在界面上仍显示上一个具体色作为占位，真相源由下面的 currentSettings.bgColor 承担。
           非透明时 input 跟着走，保证「色块选中态 + 取色器显示值」两处一致。 */
        if (color !== '#00000000') bgColorInput.value = color;
        currentSettings.bgColor = color;
        persistSettings(true);
      } else if (targetType === 'aiIconColor') {
        if (aiColorInput) aiColorInput.value = color;
        currentSettings.aiIconColor = color;
        persistSettings(true);
      }
      updateColorDotActiveStates();
    };
    dot.addEventListener('click', activateDot);
    dot.addEventListener('keydown', (e) => {
      const key = (e as KeyboardEvent).key;
      if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        activateDot();
      }
    });
  });

  fontSizeRange.addEventListener('input', () => {
    fontSizeVal.textContent = `${fontSizeRange.value} px`;
    persistSettings();
  });

  bgOpacityRange.addEventListener('input', () => {
    bgOpacityVal.textContent = `${bgOpacityRange.value}%`;
    persistSettings();
  });

  quickPanelHeightRange?.addEventListener('input', () => {
    if (quickPanelHeightVal) {
      quickPanelHeightVal.textContent = formatQuickPanelHeight(parseInt(quickPanelHeightRange.value, 10) || 0);
    }
    persistSettings();
  });

  btnToggleKey.addEventListener('click', () => {
    if (apiKeyInput.type === 'password') {
      apiKeyInput.type = 'text';
      btnToggleKey.setAttribute('aria-pressed', 'true');
      btnToggleKey.innerHTML = `<span style="display:inline-flex;width:14px;height:14px;align-items:center;">${ICON_PREVIEW_CLOSE}</span>`;
    } else {
      apiKeyInput.type = 'password';
      btnToggleKey.setAttribute('aria-pressed', 'false');
      btnToggleKey.innerHTML = `<span style="display:inline-flex;width:14px;height:14px;align-items:center;">${ICON_PREVIEW_OPEN}</span>`;
    }
  });

  btnTestApi.addEventListener('click', handleTestApi);
}

/**
 * 从 API 接口获取可用模型列表
 */
async function fetchModelsFromApi() {
  /* 用**当前厂牌**的 Key 与端点去拉（不再用 service 拼端点：Claude / 通义 / Kimi / GLM
     的 service 也是 'openai'，拼出来会打到 api.openai.com 上） */
  const provider = activeProvider();
  const apiKey = apiKeyInput.value.trim();
  const apiBaseUrl = apiBaseUrlInput.value.trim() || provider.defaultBaseUrl;

  if (!apiKey && provider.service !== 'google') {
    if (fetchModelsStatus) {
      fetchModelsStatus.className = 'sub-status-msg error';
      fetchModelsStatus.innerHTML = `<span style="display:inline-flex;width:12px;height:12px;margin-right:4px;vertical-align:-1px;">${ICON_ALERT}</span>请先在上方填入 API Key 再点击获取模型`;
    }
    apiKeyInput.focus();
    return;
  }

  if (btnFetchModels) {
    btnFetchModels.disabled = true;
    btnFetchModels.innerHTML = `<span class="hourglass-flip-anim" style="display:inline-flex;width:12px;height:12px;margin-right:4px;">${ICON_HOURGLASS}</span>拉取中...`;
  }
  if (fetchModelsStatus) {
    fetchModelsStatus.className = 'sub-status-msg loading';
    fetchModelsStatus.textContent = `正在通过 ${provider.name} 的接口获取可用模型列表...`;
  }

  const querySettings: ExtensionSettings = stripCustomFonts({
    ...currentSettings,
    service: provider.service,
    providerId: provider.id,
    apiKey,
    apiBaseUrl
  });

  safeSendMessage<{ success?: boolean; models?: ModelChoice[]; error?: string }>(
    {
      type: 'FETCH_MODELS',
      payload: { settings: querySettings }
    },
    (r) => {
      const res = r.ok ? r.response : null;
      if (btnFetchModels) {
        btnFetchModels.disabled = false;
        btnFetchModels.innerHTML = `<span style="display:inline-flex;width:12px;height:12px;align-items:center;margin-right:3px;">${ICON_REFRESH}</span>获取模型列表`;
      }
      if (!r.ok) {
        if (fetchModelsStatus) {
          renderStatus(fetchModelsStatus, 'sub-status-msg error', ICON_ALERT, `通信异常: ${r.message || '后台无响应'}`);
        }
        return;
      }

      if (res && res.success && Array.isArray(res.models) && res.models.length > 0) {
        // 缓存键按**厂牌**（cached_models_<providerId>），与设置页同一条
        chrome.storage.local.set({ [cachedModelsKey(provider.id)]: res.models });
        // 请求期间若用户切去了别的厂牌，只落缓存、不污染当前下拉框和模型配置
        if (activeProvider().id !== provider.id) return;

        if (fetchModelsStatus) {
          fetchModelsStatus.className = 'sub-status-msg success';
          renderStatus(
            fetchModelsStatus,
            'sub-status-msg success',
            ICON_CHECK,
            `成功获取到 ${res.models.length} 个可用模型！`
          );
        }

        // 重新渲染下拉列表：只放这次拉到的真实列表（+ 当前设置那一行），不拿预置清单补位
        renderModelOptions(res.models, modelNameInput.value.trim());

        // 如果目前未指定模型名称，自动推荐选中第一个
        if (!modelNameInput.value.trim()) {
          const first = res.models[0].id;
          modelSelect.value = first;
          modelNameInput.value = first;
          persistSettings(true);
        }
      } else {
        if (activeProvider().id !== provider.id) return;
        if (fetchModelsStatus) {
          fetchModelsStatus.className = 'sub-status-msg error';
          renderStatus(
            fetchModelsStatus,
            'sub-status-msg error',
            ICON_ALERT,
            `获取失败: ${res?.error || '接口未返回模型列表'}`
          );
        }
      }
    }
  );
}

/**
 * 测试连接翻译服务与响应延迟
 */
async function handleTestApi() {
  const latencyBadge = document.getElementById('test-latency-badge') as HTMLElement;
  testStatus.className = 'status-msg';
  testStatus.textContent = '正在发起请求并测试往返延迟...';
  if (latencyBadge) {
    latencyBadge.className = 'latency-badge hidden';
    latencyBadge.textContent = '';
  }
  btnTestApi.disabled = true;
  btnTestApi.textContent = '测试中...';

  if (settingsLoaded) persistSettings(true);
  const provider = activeProvider();
  const activeModelName = currentSettings.modelName?.trim() || '';
  const lightSettings = stripCustomFonts(currentSettings);

  const testSample = currentSettings.scenario === 'vtuber'
    ? ["Wait, chat, did you see that?! That was totally yabai www!"]
    : ["Hello! We are testing YouTube subtitle translation."];

  const startTime = performance.now();

  safeSendMessage<{ success?: boolean; translations?: string[]; error?: string }>(
    {
      type: 'TRANSLATE_BATCH',
      payload: {
        texts: testSample,
        targetLang: currentSettings.targetLang,
        settings: lightSettings,
        noFallback: true,   // 关键：测试连接严禁自动回退到谷歌翻译！必须真实验证当前端点
        bypassCache: true   // 关键：测试连接必须跳过缓存，进行真实的网络端点探测！
      }
    },
    (r) => {
      const res = r.ok ? r.response : null;
      const latencyMs = Math.round(performance.now() - startTime);
      btnTestApi.disabled = false;
      btnTestApi.textContent = '测试连接与延迟';

      // 请求期间若用户切换了服务商/厂牌，丢弃旧通道的响应，避免污染当前面板状态
      if (activeProvider().id !== provider.id) return;

      if (latencyBadge) {
        latencyBadge.classList.remove('hidden');
        latencyBadge.textContent = `${latencyMs} ms`;
        if (latencyMs < 600) {
          latencyBadge.className = 'latency-badge latency-fast';
          latencyBadge.title = `响应耗时: ${latencyMs}ms (极速，字幕秒级跟随)`;
        } else if (latencyMs < 1800) {
          latencyBadge.className = 'latency-badge latency-medium';
          latencyBadge.title = `响应耗时: ${latencyMs}ms (良好，滑动窗口预取无卡顿)`;
        } else {
          latencyBadge.className = 'latency-badge latency-slow';
          latencyBadge.title = `响应耗时: ${latencyMs}ms (较慢，大模型深度推理或中转网络延迟)`;
        }
      }

      if (r.ok && res && res.success && res.translations && res.translations.length > 0) {
        testStatus.className = 'status-msg success';
        let serviceLabel = 'Google 翻译';
        if (provider.service !== 'google') {
          serviceLabel = activeModelName ? `${provider.name} [${activeModelName}]` : provider.name;
        }
        renderStatus(
          testStatus,
          'status-msg success',
          ICON_CHECK,
          `连通正常 (${serviceLabel}) · 耗时 ${latencyMs}ms：`,
          `"${res.translations[0]}"`
        );
      } else {
        testStatus.className = 'status-msg error';
        if (latencyBadge) {
          latencyBadge.className = 'latency-badge latency-error';
          latencyBadge.textContent = `异常 (${latencyMs}ms)`;
        }
        renderStatus(
          testStatus,
          'status-msg error',
          ICON_ALERT,
          `连接失败 (耗时 ${latencyMs}ms)：${(!r.ok ? r.message : res?.error) || '请求未响应'}`
        );
      }
    }
  );
}

/**
 * 实时更新预览效果
 */
function updatePreview() {
  const {
    fontSize,
    bgOpacity,
    displayMode,
    layoutOrder,
    scenario,
    reasoningEffort,
    fontFamily,
    bgColor = '#0f172a',
    origColor = '#e2e8f0',
    transColor = '#38bdf8',
    aiIconColor = '#fbbf24'
  } = currentSettings;

  previewBox.style.backgroundColor = hexToRgba(bgColor, bgOpacity);
  /* 「透明」= 无底色 + 无毛玻璃。预览块自身带 backdrop-filter: blur(12px)（模拟磨砂观感），
     透明时必须一并去掉，否则预览仍是糊的、与真实字幕观感不一致，用户会觉得「透明没生效」。
     用类名切换而不是内联改，样式仍归 style.css 管。 */
  previewBox.classList.toggle('is-bg-transparent', bgColor === '#00000000');
  if (previewAi) {
    previewAi.style.color = aiIconColor;
  }

  previewOrig.style.textShadow = '0 0 2px #000, 0 0 4px #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 5px rgba(0,0,0,0.9)';
  previewTrans.style.textShadow = '0 0 2px #000, 0 0 4px #000, -1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000, 0 2px 5px rgba(0,0,0,0.9)';

  previewOrig.style.color = origColor;
  previewTrans.style.color = transColor;

  const stack = fontStackOf(fontFamily, localCustomFonts);
  for (const el of [previewOrig, previewTrans]) {
    if (stack) el.style.fontFamily = stack;
    else el.style.removeProperty('font-family');
  }
  const customFont = findCustomFont(localCustomFonts, fontFamily);
  if (customFont) void ensureCustomFontRegistered(customFont);

  if (layoutOrder === 'translation_top') {
    previewTrans.style.fontSize = `${fontSize}px`;
    previewTrans.style.fontWeight = '600';
    previewOrig.style.fontSize = `${Math.round(fontSize * 0.8)}px`;
    previewOrig.style.fontWeight = '500';
    previewOrig.style.opacity = '0.92';
  } else {
    previewOrig.style.fontSize = `${fontSize}px`;
    previewOrig.style.fontWeight = '600';
    previewTrans.style.fontSize = `${Math.round(fontSize * 0.88)}px`;
    previewTrans.style.fontWeight = '500';
    previewOrig.style.opacity = '1';
  }

  if (scenario === 'vtuber') {
    previewOrig.textContent = 'Wait, chat, did you see that?! That was totally yabai www!';
    if (reasoningEffort === 'high') {
      previewTrans.textContent = '等等弹幕区的大家，刚才你们看到了吗？！这也太牙白了吧笑死www！';
    } else if (reasoningEffort === 'low') {
      previewTrans.textContent = '等等观众们，看到了吗？！这真的太糟了草www！';
    } else {
      previewTrans.textContent = '等等聊天室，你们看见那个了吗？太糟糕了哈哈哈！';
    }
  } else {
    previewOrig.textContent = "So today we're going to build a browser extension.";
    previewTrans.textContent = '所以今天我们来构建一个浏览器扩展。';
  }

  if (displayMode === 'translation_only') {
    previewOrig.style.display = 'none';
    previewTrans.style.display = 'block';
  } else if (displayMode === 'original_only') {
    previewOrig.style.display = 'block';
    previewTrans.style.display = 'none';
  } else {
    previewOrig.style.display = 'block';
    previewTrans.style.display = 'block';
  }

  if (layoutOrder === 'translation_top') {
    previewBox.style.flexDirection = 'column-reverse';
  } else {
    previewBox.style.flexDirection = 'column';
  }
}


/* ───────────────────── 术语与场景页（v0.2.9） ───────────────────── */

let customPacks: CustomPacks = { glossaries: [], scenes: [] };

async function initPacksUI(): Promise<void> {
  customPacks = await loadCustomPacks();
  renderSceneList();
  renderGlossaryPackList();
}

/* ───────────────── 可折叠分区：翻译场景 / 术语库（v0.4.2 问题 3） ─────────────────
 * 折叠状态只是 **UI 偏好**，存 chrome.storage.local 的 yt_sub_popup_pack_sections
 * （{ scene: boolean, glossary: boolean }，true = 展开），**不写进 ExtensionSettings**，
 * 也不进翻译缓存键。收起态用 inert 让内容不可聚焦（不是只靠视觉隐藏），
 * 展开走 grid-template-rows 0fr → 1fr + opacity，与设置页两个 .fold 完全同口径。
 */
const PACK_SECTIONS_KEY = 'yt_sub_popup_pack_sections';
type PackSectionKey = 'scene' | 'glossary';
const packSectionOpen: Record<PackSectionKey, boolean> = { scene: false, glossary: false };

function packSectionNodes(key: PackSectionKey): {
  section: HTMLElement | null;
  toggle: HTMLButtonElement | null;
  body: HTMLElement | null;
} {
  return key === 'scene'
    ? { section: sceneSectionEl, toggle: sceneSectionToggle, body: sceneSectionBody }
    : { section: glossarySectionEl, toggle: glossarySectionToggle, body: glossarySectionBody };
}

/** 就地切折叠态（不重建卡片列表，勾选 / 选中态 / 上传按钮原样保留） */
function syncPackSectionState(key: PackSectionKey, open: boolean): void {
  const { section, toggle, body } = packSectionNodes(key);
  if (!section || !toggle || !body) return;

  toggle.setAttribute('aria-expanded', String(open));
  toggle.title = open ? '收起完整列表' : '展开完整列表';
  body.inert = !open;

  if (open) {
    /* 先摘 hidden 并强制一次布局，让「0fr + opacity 0」的起点先落地，过渡才播得出来 */
    body.hidden = false;
    void body.offsetHeight;
    section.classList.add('is-open');
  } else {
    section.classList.remove('is-open');
  }
}

function savePackSectionState(): void {
  try {
    chrome.storage.local.set({ [PACK_SECTIONS_KEY]: { ...packSectionOpen } });
  } catch {
    /* 存储不可用就只在本次会话里记住，不影响展开 / 收起 */
  }
}

/** 读回上次的展开状态（刷新弹窗后保持）；没存过 = 两个都收起 */
function loadPackSectionState(): Promise<void> {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get([PACK_SECTIONS_KEY], (res) => {
        void chrome.runtime.lastError;
        const saved = res?.[PACK_SECTIONS_KEY];
        if (saved && typeof saved === 'object') {
          for (const key of ['scene', 'glossary'] as PackSectionKey[]) {
            packSectionOpen[key] = (saved as Record<string, unknown>)[key] === true;
            syncPackSectionState(key, packSectionOpen[key]);
          }
        }
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

function bindPackSectionEvents(): void {
  /* 初始态一律收起（HTML 里已是 aria-expanded="false" + body hidden），
     这里补上 inert —— 收起的面板才是真的不可聚焦、不进 tab 序列 */
  syncPackSectionState('scene', packSectionOpen.scene);
  syncPackSectionState('glossary', packSectionOpen.glossary);

  for (const key of ['scene', 'glossary'] as PackSectionKey[]) {
    packSectionNodes(key).toggle?.addEventListener('click', () => {
      packSectionOpen[key] = !packSectionOpen[key];
      syncPackSectionState(key, packSectionOpen[key]);
      savePackSectionState();
    });
  }
}

function showPackStatus(message: string, kind: 'ok' | 'error' | 'warn' = 'ok'): void {
  if (!packStatusEl) return;
  packStatusEl.textContent = message;
  packStatusEl.style.color = kind === 'error' ? '#f87171' : kind === 'warn' ? '#fbbf24' : '#34d399';
  window.setTimeout(() => {
    if (packStatusEl.textContent === message) {
      packStatusEl.textContent = '';
    }
  }, 5000);
}

function getEnabledPackIds(): string[] {
  const ids = currentSettings.glossaryPacks;
  return Array.isArray(ids) && ids.length > 0 ? ids : DEFAULT_GLOSSARY_PACKS.slice();
}

/** 场景卡片列表（内置 + 上传） */
function renderSceneList(): void {
  const scenes = getAllScenes(customPacks);
  const activeId = currentSettings.scenario || 'vtuber';

  // 同步隐藏 select（保存逻辑依赖它）
  if (scenarioSelect) {
    scenarioSelect.innerHTML = '';
    for (const scene of scenes) {
      const option = document.createElement('option');
      option.value = scene.id;
      option.textContent = scene.name;
      scenarioSelect.appendChild(option);
    }
    scenarioSelect.value = activeId;
  }

  const activeScene = scenes.find((s) => s.id === activeId);
  if (sceneActiveBadgeEl) {
    sceneActiveBadgeEl.textContent = activeScene?.name || '通用日常';
  }
  /* v0.5.0：收起态多一行副标题，写清「当前这个场景是干什么的」，
     否则折叠后只剩一个名字 + 数字，信息量太低 */
  const sceneDescEl = document.getElementById('scene-active-desc');
  if (sceneDescEl) {
    sceneDescEl.textContent =
      activeScene?.hint || activeScene?.description || '决定译文语气、人称与敬语';
  }
  /* 收起态摘要：「当前场景名 · 共 N 个」（场景名在 #scene-active-badge 里） */
  if (sceneSectionCountEl) {
    sceneSectionCountEl.textContent = `共 ${scenes.length} 个`;
  }
  if (!sceneListEl) return;

  sceneListEl.innerHTML = '';
  for (const scene of scenes) {
    const card = document.createElement('div');
    card.className = 'pack-card clickable' + (scene.id === activeId ? ' active' : '');

    const main = document.createElement('div');
    main.className = 'pack-main';
    const nameRow = document.createElement('div');
    nameRow.className = 'pack-name-row';
    const name = document.createElement('span');
    name.className = 'pack-name';
    name.textContent = scene.name;
    const badge = document.createElement('span');
    badge.className = 'badge' + (scene.prompt ? '' : ' pack-badge-empty');
    badge.textContent = scene.prompt ? (scene.builtIn ? '内置' : '已上传') : '待上传';
    nameRow.append(name, badge);
    const desc = document.createElement('span');
    desc.className = 'pack-desc';
    desc.textContent = scene.hint || scene.description;
    main.append(nameRow, desc);

    const actions = document.createElement('div');
    actions.className = 'pack-actions';
    const useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'btn-chip';
    useBtn.textContent = scene.id === activeId ? '使用中' : '使用';
    useBtn.disabled = scene.id === activeId || !scene.prompt;
    useBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      selectScene(scene);
    });
    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'btn-chip';
    uploadBtn.textContent = '上传';
    uploadBtn.title = `上传「${scene.name}」场景包（JSON）`;
    uploadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      sceneUploadInput?.click();
    });
    actions.append(useBtn, uploadBtn);

    card.append(main, actions);
    card.addEventListener('click', () => {
      if (!scene.prompt) {
        showPackStatus('该场景为占位类别，请先上传场景包后再使用', 'warn');
        return;
      }
      selectScene(scene);
    });
    sceneListEl.appendChild(card);
  }
}

function selectScene(scene: ScenePack): void {
  if (!scene.prompt) {
    showPackStatus('该场景尚未配置提示词', 'warn');
    return;
  }
  currentSettings.scenario = scene.id;
  if (scenarioSelect) scenarioSelect.value = scene.id;
  persistSettings(true);
  renderSceneList();
  updatePreview();
  showPackStatus(`已切换到「${scene.name}」场景`, 'ok');
}

/** 术语库包卡片列表（内置 + 上传） */
function renderGlossaryPackList(): void {
  const packs = getAllGlossaryPacks(customPacks);
  const enabled = getEnabledPackIds();

  if (glossaryTotalBadgeEl) {
    const total = packs.filter((p) => enabled.includes(p.id)).reduce((sum, p) => sum + p.entries.length, 0);
    glossaryTotalBadgeEl.textContent = `${total} 条`;
    glossaryTotalBadgeEl.title = `启用 ${enabled.length} 个术语库`;
  }
  /* 收起态摘要：注入开关状态 + 包总数 */
  if (glossaryStateEl) {
    const on = currentSettings.glossaryEnabled !== false;
    glossaryStateEl.textContent = on ? '注入开' : '注入关';
    glossaryStateEl.className = on ? 'badge badge-accent' : 'badge';
    glossaryStateEl.title = on ? '术语库正在注入翻译请求' : '已关闭注入：包与条目仍保留';
  }
  if (glossaryPackCountEl) {
    glossaryPackCountEl.textContent = `${packs.length} 个库`;
    glossaryPackCountEl.title = `启用 ${enabled.length} 个`;
  }
  if (!glossaryPackListEl) return;

  glossaryPackListEl.innerHTML = '';
  for (const pack of packs) {
    const card = document.createElement('div');
    card.className = 'pack-card clickable';

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'pack-main pack-preview-hit';
    main.title = `预览「${pack.name}」术语条目`;
    main.addEventListener('click', (e) => {
      e.stopPropagation();
      previewPack(pack);
    });
    const nameRow = document.createElement('div');
    nameRow.className = 'pack-name-row';
    const name = document.createElement('span');
    name.className = 'pack-name';
    name.textContent = pack.name;
    const countBadge = document.createElement('span');
    countBadge.className = 'badge' + (pack.entries.length === 0 ? ' pack-badge-empty' : '');
    countBadge.textContent = `${pack.entries.length} 条`;
    nameRow.append(name, countBadge);
    const desc = document.createElement('span');
    desc.className = 'pack-desc';
    desc.textContent = pack.description;
    main.append(nameRow, desc);

    const actions = document.createElement('div');
    actions.className = 'pack-actions';
    const toggle = document.createElement('label');
    toggle.className = 'pack-toggle';
    toggle.addEventListener('click', (e) => e.stopPropagation());
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = enabled.includes(pack.id);
    checkbox.disabled = pack.entries.length === 0;
    checkbox.addEventListener('change', () => togglePack(pack, checkbox.checked));
    toggle.append(checkbox, document.createTextNode(' 启用'));

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'btn-chip';
    uploadBtn.textContent = '上传';
    uploadBtn.title = `向「${pack.name}」类别上传术语库（JSON）`;
    uploadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      glossaryUploadInput?.click();
    });
    actions.append(toggle, uploadBtn);

    if (!pack.builtIn) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-chip';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        handleDeletePack(pack);
      });
      actions.append(delBtn);
    }

    card.append(main, actions);
    card.addEventListener('click', () => previewPack(pack));
    glossaryPackListEl.appendChild(card);
  }
}

function togglePack(pack: GlossaryPack, enabledOn: boolean): void {
  const current = getEnabledPackIds();
  const next = enabledOn
    ? Array.from(new Set([...current, pack.id]))
    : current.filter((id) => id !== pack.id);
  currentSettings.glossaryPacks = next;
  persistSettings(true);
  renderGlossaryPackList();
  showPackStatus(`「${pack.name}」已${enabledOn ? '启用' : '停用'}`, 'ok');
}

function previewPack(pack: GlossaryPack): void {
  if (!packPreviewEl) return;
  packPreviewEl.classList.remove('hidden');
  packPreviewEl.innerHTML = '';

  const title = document.createElement('div');
  title.className = 'pack-preview-title';
  title.textContent = `${pack.name} · ${pack.entries.length} 条${pack.entries.length > 60 ? '（显示前 60 条）' : ''}`;
  packPreviewEl.appendChild(title);

  if (pack.entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'glossary-empty';
    empty.textContent = '该类别暂无内容，可通过「上传」导入术语库 JSON';
    packPreviewEl.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const entry of pack.entries.slice(0, 60)) {
    const row = document.createElement('div');
    row.className = 'glossary-item';
    const main = document.createElement('div');
    main.className = 'glossary-item-main';
    const ja = document.createElement('span');
    ja.className = 'glossary-ja';
    ja.textContent = entry.ja;
    const arrow = document.createElement('span');
    arrow.className = 'glossary-arrow';
    arrow.textContent = '→';
    const zh = document.createElement('span');
    zh.className = 'glossary-zh';
    zh.textContent = entry.zh;
    main.append(ja, arrow, zh);
    const meta = document.createElement('span');
    meta.className = 'glossary-meta';
    meta.textContent = GLOSSARY_CATEGORY_LABELS[entry.category] || '用语';
    meta.title = `来源：${entry.source}`;
    row.append(main, meta);
    frag.appendChild(row);
  }
  packPreviewEl.appendChild(frag);
}

async function handleDeletePack(pack: GlossaryPack): Promise<void> {
  if (!window.confirm(`确定删除自定义术语库「${pack.name}」？该操作不可恢复。`)) return;
  const packs = customPacks.glossaries.filter((p) => p.id !== pack.id);
  const ok = await saveGlossaryPacks(packs);
  if (!ok) {
    showPackStatus('删除失败：本地存储不可用', 'error');
    return;
  }
  customPacks = { ...customPacks, glossaries: packs };
  currentSettings.glossaryPacks = getEnabledPackIds().filter((id) => id !== pack.id);
  persistSettings(true);
  renderGlossaryPackList();
  if (packPreviewEl) {
    packPreviewEl.classList.add('hidden');
    packPreviewEl.innerHTML = '';
  }
  showPackStatus(`已删除「${pack.name}」`, 'ok');
}

const MAX_PACK_FILE_BYTES = 1024 * 1024;

async function handleGlossaryUpload(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > MAX_PACK_FILE_BYTES) {
    showPackStatus('上传失败：文件超过 1 MB 上限', 'error');
    return;
  }
  try {
    const json = JSON.parse(await file.text());
    const result = validateGlossaryPack(json);
    if (!result.ok || !result.pack) {
      showPackStatus(`上传失败：${result.errors.slice(0, 3).join('；')}`, 'error');
      return;
    }
    const newPack = result.pack;
    if (BUILTIN_GLOSSARY_PACKS.some((p) => p.name === newPack.name)) {
      newPack.name = `${newPack.name}（自定义）`;
    }
    const replacedIds = new Set(customPacks.glossaries.filter((p) => p.name === newPack.name).map((p) => p.id));
    const packs = [...customPacks.glossaries.filter((p) => p.name !== newPack.name), newPack];
    const ok = await saveGlossaryPacks(packs);
    if (!ok) {
      showPackStatus('保存失败：本地存储不可用', 'error');
      return;
    }
    customPacks = { ...customPacks, glossaries: packs };
    const cleanedEnabled = getEnabledPackIds().filter((id) => !replacedIds.has(id));
    currentSettings.glossaryPacks = Array.from(new Set([...cleanedEnabled, newPack.id]));
    persistSettings(true);
    renderGlossaryPackList();
    previewPack(newPack);
    showPackStatus(`已导入「${newPack.name}」${newPack.entries.length} 条，并自动启用`, 'ok');
  } catch (err: any) {
    showPackStatus(`解析失败：${err?.message || '不是合法 JSON'}`, 'error');
  }
}

async function handleSceneUpload(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > MAX_PACK_FILE_BYTES) {
    showPackStatus('上传失败：文件超过 1 MB 上限', 'error');
    return;
  }
  try {
    const json = JSON.parse(await file.text());
    const result = validateScenePack(json);
    if (!result.ok || !result.pack) {
      showPackStatus(`上传失败：${result.errors.slice(0, 3).join('；')}`, 'error');
      return;
    }
    const newPack = result.pack;
    if (BUILTIN_SCENES.some((p) => p.name === newPack.name)) {
      newPack.name = `${newPack.name}（自定义）`;
    }
    const replacedIds = new Set(customPacks.scenes.filter((p) => p.name === newPack.name).map((p) => p.id));
    const packs = [...customPacks.scenes.filter((p) => p.name !== newPack.name), newPack];
    const ok = await saveScenePacks(packs);
    if (!ok) {
      showPackStatus('保存失败：本地存储不可用', 'error');
      return;
    }
    customPacks = { ...customPacks, scenes: packs };
    if (replacedIds.has(currentSettings.scenario)) {
      currentSettings.scenario = newPack.id;
      persistSettings(true);
    }
    renderSceneList();
    showPackStatus(`已导入场景「${newPack.name}」，在列表中点击「使用」即可切换`, 'ok');
  } catch (err: any) {
    showPackStatus(`解析失败：${err?.message || '不是合法 JSON'}`, 'error');
  }
}

/**
 * Product facts our local connectors know about the supported agents.
 * These are routing hints and UI copy, not predictions of account quotas.
 * No quota number is shipped here: quotas are read from the provider or
 * calibrated explicitly by the owner of the account.
 */

export const TASK_TYPES = ['coding', 'office', 'research', 'writing', 'general']
export const PRIORITIES = ['balanced', 'quality', 'quota']
export const MODES = ['read-only', 'workspace-write']

export const TYPE_LABELS = {
  coding: { zh: '编程开发', en: 'Coding' },
  office: { zh: '办公文档', en: 'Office' },
  research: { zh: '调研分析', en: 'Research' },
  writing: { zh: '写作润色', en: 'Writing' },
  general: { zh: '通用任务', en: 'General' },
}

export const PRIORITY_LABELS = {
  balanced: { zh: '均衡', en: 'Balanced' },
  quality: { zh: '质量优先', en: 'Quality first' },
  quota: { zh: '省额度优先', en: 'Save quota first' },
}

export const AGENT_CATALOG = [
  {
    id: 'workbuddy',
    name: 'WorkBuddy',
    vendor: '腾讯',
    vendorEn: 'Tencent',
    glyph: 'W',
    accent: '#2f7df6',
    typeScores: { office: 1.0, research: 0.88, writing: 0.86, general: 0.72, coding: 0.22 },
    cliCommands: ['codebuddy', 'cbc', 'workbuddy'],
    appHint: 'WorkBuddy 桌面端',
    cliHint: '安装并登录 WorkBuddy Code CLI（codebuddy）后可直接派发',
    cliHintEn: 'Install and sign in to WorkBuddy Code CLI (codebuddy) to dispatch directly',
    defaultUnit: '积分',
    quotaPeriod: 'monthly',
    benefit: {
      id: 'workbuddy-daily-checkin',
      title: '每日签到积分',
      docUrl: 'https://www.workbuddy.ai/docs/zh/workbuddy/check-in-credits',
    },
  },
  {
    id: 'trae',
    name: 'Trae CN',
    vendor: '字节跳动',
    vendorEn: 'ByteDance',
    glyph: 'T',
    accent: '#ef4b4b',
    typeScores: { coding: 1.0, general: 0.55, writing: 0.38, research: 0.38, office: 0.28 },
    cliCommands: ['trae', 'trae-cli'],
    appHint: 'Trae CN 桌面端',
    cliHint: '如已安装 Trae CLI，请在设置中填写可执行文件与启动参数（提示词经 stdin 传入）',
    cliHintEn: 'If a Trae CLI is installed, set its executable and launch arguments in Settings (the prompt is passed through stdin)',
    defaultUnit: '次',
    quotaPeriod: 'monthly',
  },
  {
    id: 'codex',
    name: 'Codex',
    vendor: 'OpenAI',
    vendorEn: 'OpenAI',
    glyph: 'C',
    accent: '#0fa37f',
    typeScores: { coding: 1.0, research: 0.56, general: 0.6, writing: 0.45, office: 0.33 },
    cliCommands: ['codex'],
    appHint: 'Codex 桌面端',
    cliHint: 'Codex CLI 已内置：使用 codex exec；登录后可读取官方额度窗口',
    cliHintEn: 'Codex CLI found: runs codex exec; sign in to read official quota windows',
    defaultUnit: '次',
    quotaPeriod: 'rolling',
    autoQuota: 'codex-rate-limits',
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    vendor: 'Anthropic',
    vendorEn: 'Anthropic',
    glyph: 'Cl',
    accent: '#c66b4f',
    typeScores: { coding: 0.96, writing: 0.9, research: 0.8, general: 0.8, office: 0.36 },
    cliCommands: ['claude'],
    appHint: 'Claude Code CLI',
    cliHint: '已检测到 Claude Code CLI，可使用 claude -p 无头执行',
    cliHintEn: 'Claude Code CLI found: runs claude -p headless',
    defaultUnit: 'USD',
    quotaPeriod: 'monthly',
  },
  {
    id: 'qoder',
    name: 'Qoder',
    vendor: '阿里',
    vendorEn: 'Alibaba',
    glyph: 'Q',
    accent: '#7b61ff',
    typeScores: { coding: 0.98, general: 0.56, research: 0.42, writing: 0.32, office: 0.22 },
    cliCommands: ['qodercli', 'qodercn', 'qoder'],
    appHint: 'Qoder 桌面端',
    cliHint: '安装并登录 Qoder CLI（qodercli）后可直接派发',
    cliHintEn: 'Install and sign in to Qoder CLI (qodercli) to dispatch directly',
    defaultUnit: 'Credits',
    quotaPeriod: 'monthly',
  },
]

export const AGENT_BY_ID = Object.fromEntries(AGENT_CATALOG.map(agent => [agent.id, agent]))

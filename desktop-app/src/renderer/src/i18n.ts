import type { LlmProvider, Lang, PlanStep } from '../../shared/types'

const shapesVi: Record<string, string> = { flower: 'bông hoa', star: 'ngôi sao', heart: 'trái tim', circle: 'hình tròn' }

type Change = { value: number; unit: string }

function changes(s: PlanStep): { length?: Change; width?: Change } {
  const pick = (cm?: number, pct?: number): Change | undefined =>
    cm != null ? { value: cm, unit: ' cm' } : pct != null ? { value: pct, unit: '%' } : undefined
  return { length: pick(s.length_delta_cm, s.length_percent), width: pick(s.width_delta_cm, s.width_percent) }
}

const sizeText = (s: PlanStep): string =>
  s.before && s.after ? ` (${s.before[0]}×${s.before[1]} → ${s.after[0]}×${s.after[1]} cm)` : ''

/** "Tăng dài 3 cm, giảm rộng 1 cm chi tiết “FRONT” (30×100 → 29×103 cm)" */
function resizeVi(s: PlanStep): string {
  const c = changes(s)
  const parts: string[] = []
  if (c.length) parts.push(`${c.length.value >= 0 ? 'Tăng' : 'Giảm'} dài ${Math.abs(c.length.value)}${c.length.unit}`)
  if (c.width) parts.push(`${c.width.value >= 0 ? 'tăng' : 'giảm'} rộng ${Math.abs(c.width.value)}${c.width.unit}`)
  const text = parts.join(', ')
  const target = s.piece ? `chi tiết “${s.piece}”` : 'tất cả chi tiết'
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} ${target}${sizeText(s)}`
}

/** "Lengthen by 3 cm, narrow by 1 cm piece “FRONT” (30×100 → 29×103 cm)" */
function resizeEn(s: PlanStep): string {
  const c = changes(s)
  const parts: string[] = []
  if (c.length) parts.push(`${c.length.value >= 0 ? 'lengthen' : 'shorten'} by ${Math.abs(c.length.value)}${c.length.unit}`)
  if (c.width) parts.push(`${c.width.value >= 0 ? 'widen' : 'narrow'} by ${Math.abs(c.width.value)}${c.width.unit}`)
  const text = parts.join(', ')
  const target = s.piece ? `piece “${s.piece}”` : 'every piece'
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}: ${target}${sizeText(s)}`
}

const vi = {
  appTitle: 'PatternPilot',
  tabChat: 'Trò chuyện',
  tabSettings: 'Cài đặt',
  optitex: 'Optitex 25',
  detected: 'Đã phát hiện',
  notDetected: 'Không tìm thấy',
  mcp: 'Máy chủ MCP',
  mcpConnected: 'Đã kết nối',
  mcpConnecting: 'Đang kết nối…',
  mcpError: 'Lỗi',
  mcpStopped: 'Chưa chạy',
  pdsCommands: 'Lệnh PDS',
  markerCommands: 'Lệnh Marker',
  windows: 'Cửa sổ đang mở',
  noWindows: 'Không có cửa sổ PDS/Marker nào',
  refresh: 'Làm mới',
  reconnect: 'Kết nối lại',
  placeholder: 'Nhập yêu cầu, ví dụ: Tìm lệnh lưu file marker…',
  send: 'Gửi',
  stop: 'Dừng',
  newChat: 'Task mới',
  tabTasks: 'Task',
  tabAccount: 'Tài khoản',
  pageChatHint: 'Ra lệnh cho Optitex PDS và Marker bằng lời',
  connection: 'Kết nối',
  theme: 'Giao diện',
  themeSystem: 'Theo Windows',
  themeLight: 'Sáng',
  themeDark: 'Tối',
  appearance: 'Hiển thị',
  accountDevice: 'Máy này',
  accountEmail: 'Email',
  accountCompany: 'Công ty',
  accountUsage: (used: number, quota: number) => `Đã dùng ${used}/${quota} lượt AI tháng này`,
  guideHelp: 'Hướng dẫn',
  guideNext: 'Tiếp',
  guideBack: 'Quay lại',
  guideSkip: 'Bỏ qua',
  guideDone: 'Bắt đầu dùng',
  guideOpenSettings: 'Mở Cài đặt',
  guideStep: (i: number, n: number) => `Bước ${i}/${n}`,
  guideSteps: [
    { title: 'Chào mừng đến với PatternPilot', body: 'PatternPilot giúp bạn chỉnh rập trong Optitex 25 bằng lời nói thường, ví dụ “tăng dài thân trước 3 cm”. Vài bước sau sẽ chỉ bạn cách bắt đầu.' },
    { title: '1. Tài khoản và gói', body: 'Bạn đã đăng nhập bằng tài khoản PatternPilot. Dòng tài khoản phía trên cho biết gói, ngày hết hạn và số lượt AI còn lại trong tháng. AI đã có sẵn trong gói, không cần khóa API. Tài khoản chỉ dùng trên máy này.' },
    { title: '2. Kiểm tra kết nối', body: 'Thanh trạng thái phía trên phải báo “Máy chủ MCP: Đã kết nối” và “Optitex 25: Đã phát hiện”, kèm số lệnh PDS và Marker. Nếu chưa, bấm “Kết nối lại” hoặc kiểm tra đường dẫn Optitex trong Cài đặt.', settings: true },
    { title: '3. Mở file rập', body: 'Kéo thả một file .pds (ví dụ mẫu quần bò) vào cửa sổ. Khi đó hiện các nút nhanh: Đọc thông số, Tăng dài 3 cm, Tăng rộng… Nên bấm “Đọc thông số” trước để app biết kích thước từng chi tiết.' },
    { title: '4. Ra lệnh và duyệt', body: 'Gõ yêu cầu vào ô chat rồi Enter. Trước khi Optitex chạy thật, app luôn hiện thẻ kế hoạch: các bước, kích thước trước/sau, file mới sẽ lưu. Chỉ khi bạn bấm Duyệt thì mới chạy. File gốc không bao giờ bị ghi đè.' },
    { title: '5. Xem lại các task cũ', body: 'Mỗi cuộc trò chuyện được lưu thành một task trên máy này. Bấm “Task” để mở lại, đổi tên hoặc xoá; bấm “+ Task mới” để bắt đầu việc khác. Muốn xem lại hướng dẫn này, bấm nút “?”.' }
  ],
  tasksTitle: 'Task thiết kế đã làm',
  tasksEmpty: 'Chưa có task nào. Gửi tin nhắn đầu tiên để tạo task.',
  taskOpen: 'Mở',
  taskRename: 'Đổi tên',
  taskSave: 'Lưu',
  taskCancel: 'Huỷ',
  taskDelete: 'Xoá',
  taskCurrent: 'đang mở',
  taskDeleteConfirm: (title: string) => `Xoá task “${title}”? Thao tác này không hoàn tác được.`,
  taskBusy: 'Đang xử lý yêu cầu, hãy đợi hoặc bấm Dừng trước.',
  contextReset: 'Task này được làm với model khác, nên AI bắt đầu lại ngữ cảnh. Tin nhắn cũ vẫn hiển thị ở trên.',
  thinking: 'Đang xử lý…',
  emptyChat: 'Hãy mô tả việc bạn muốn làm trong Optitex PDS hoặc Marker. Mọi thao tác thay đổi tệp hoặc màn hình đều cần bạn duyệt trước.',
  approvalTitleBatch: 'Duyệt chạy lệnh batch',
  approvalTitleLive: 'Duyệt thao tác trên giao diện',
  approvalTitlePattern: 'Duyệt: Optitex sẽ làm các việc sau',
  approvalOutput: 'File mới',
  approvalPreview: 'Xem trước hoa văn',
  approvalDetails: 'Chi tiết kỹ thuật (script)',
  dropHint: 'Thả file PDS vào đây',
  patternOpen: 'Mẫu đang mở',
  patternNone: 'Kéo thả một file PDS (ví dụ mẫu quần bò) vào cửa sổ này để bắt đầu.',
  patternRemove: 'Bỏ file',
  patternBadType: 'Chỉ nhận file .pds hoặc .dsn',
  quickRead: 'Đọc thông số',
  quickScale: 'Bản sao +5%',
  quickLonger: 'Tăng dài 3 cm',
  quickWider: 'Tăng rộng 2 cm',
  quickFlower: 'Vẽ hoa 10×10 lên túi sau',
  quickCompare: (base: string) => `So sánh với ${base}`,
  quickComparePrompt: (base: string, file: string) =>
    `So sánh từng chi tiết của mẫu mới ${file} với mẫu gốc ${base}: chi tiết nào giữ nguyên, chi tiết nào thay đổi và thay đổi bao nhiêu cm, chi tiết nào thêm hoặc bớt.`,
  patternBase: 'Mẫu gốc',
  quickReadPrompt: 'Đọc thông số mẫu của file này: liệt kê các chi tiết và kích thước.',
  quickScalePrompt: 'Tạo một file PDS mới từ mẫu này, phóng to tất cả chi tiết thêm 5%.',
  quickLongerPrompt: 'Tạo một file PDS mới từ mẫu này, tăng dài 3 cm cho tất cả chi tiết.',
  quickWiderPrompt: 'Tạo một file PDS mới từ mẫu này, tăng rộng 2 cm cho tất cả chi tiết.',
  quickFlowerPrompt: 'Tạo một file PDS mới từ mẫu này, vẽ một bông hoa 10×10 cm vào giữa túi sau.',
  planStep: (s: PlanStep): string => {
    switch (s.do) {
      case 'open': return `Mở ${s.file} (file gốc giữ nguyên, không bị sửa)`
      case 'read': return 'Xuất các chi tiết ra file tạm và đọc tên, kích thước từng chi tiết'
      case 'read_dxf': return `Đọc file ${s.file}`
      case 'size': return `Chuyển sang size ${s.size}`
      case 'scale': return `${(s.percent ?? 0) >= 0 ? 'Phóng to' : 'Thu nhỏ'} tất cả chi tiết ${Math.abs(s.percent ?? 0)}%`
      case 'motif': return `Vẽ ${shapesVi[s.shape || ''] || s.shape} ${s.width_cm}×${s.height_cm} cm vào giữa chi tiết “${s.piece}”`
      case 'resize': return resizeVi(s)
      case 'save': return s.folder ? `Lưu thành file mới ${s.file} trong thư mục ${s.folder}` : `Lưu thành file mới ${s.file}`
    }
  },
  approvalApp: 'Ứng dụng',
  approvalScript: 'Script sẽ chạy',
  approvalCommand: 'Dòng lệnh',
  approvalWarnings: 'Cảnh báo',
  approve: 'Duyệt và chạy',
  reject: 'Từ chối',
  approved: 'Đã duyệt',
  rejected: 'Đã từ chối',
  toolOk: 'xong',
  toolError: 'lỗi',
  toolWaiting: 'chờ bạn duyệt',
  logs: 'Nhật ký thực thi',
  clear: 'Xóa',
  noApiKey: 'Chưa có khóa API cho nhà cung cấp này. Vào Cài đặt để nhập khóa, hoặc đặt biến môi trường tương ứng.',
  noModel: 'Chưa chọn model. Vào Cài đặt để nhập tên model.',
  noAccountId: 'Chưa nhập Cloudflare Account ID. Vào Cài đặt để nhập.',
  externalProvider: 'Nhà cung cấp đang chọn là một ứng dụng riêng (Claude Desktop / ChatGPT). Hãy chat trong ứng dụng đó, hoặc vào Cài đặt chọn một API.',
  cancelled: 'Đã dừng.',
  language: 'Ngôn ngữ',
  sectionOptitex: 'Optitex 25',
  sectionServer: 'Máy chủ MCP (Python)',
  sectionLlm: 'Mô hình AI',
  appDir: 'Thư mục App của Optitex',
  sbcDir: 'Thư mục ScriptBuilder (.sbc)',
  runner: 'Cách chạy batch',
  runnerAuto: 'PDS.exe / Mark.exe /s (khuyến nghị)',
  runnerShell: 'shell.exe',
  shellArgs: 'Tham số shell.exe ({script} = đường dẫn .btf)',
  pythonPath: 'Python',
  serverDir: 'Thư mục mcp-server',
  provider: 'Nhà cung cấp',
  providers: {
    anthropic: 'Claude API (Anthropic)',
    'claude-desktop': 'Claude Desktop (ứng dụng)',
    openai: 'ChatGPT API (OpenAI)',
    'chatgpt-app': 'ChatGPT (ứng dụng)',
    gemini: 'Gemini API (Google)',
    cloudflare: 'Cloudflare Workers AI',
    patternpilot: 'PatternPilot'
  } as Record<LlmProvider, string>,
  providerNotes: {
    anthropic: 'Khóa từ console.anthropic.com, hoặc biến môi trường ANTHROPIC_API_KEY.',
    'claude-desktop': '',
    openai: 'Khóa từ platform.openai.com, hoặc OPENAI_API_KEY. Đổi Base URL để dùng máy chủ tương thích OpenAI khác.',
    'chatgpt-app': '',
    gemini: 'Khóa từ Google AI Studio, hoặc GEMINI_API_KEY. Nhập đúng tên model Gemini đang có trong tài khoản.',
    cloudflare: 'API token có quyền Workers AI, hoặc CLOUDFLARE_API_TOKEN. Chọn model có "Function calling" trong danh mục Workers AI.',
    patternpilot: ''
  } as Record<LlmProvider, string>,
  loginTitle: 'Đăng nhập PatternPilot',
  loginIntro: 'Đăng nhập bằng tài khoản PatternPilot. Mỗi tài khoản chỉ dùng trên 1 máy; lần đăng nhập đầu sẽ gắn tài khoản với máy này.',
  loginEmail: 'Email',
  loginPassword: 'Mật khẩu',
  loginButton: 'Đăng nhập',
  loginBusy: 'Đang đăng nhập…',
  loginRegister: 'Chưa có tài khoản? Đăng ký dùng thử',
  loginNoAccount: 'Chưa có tài khoản? Đăng ký trên web PatternPilot hoặc liên hệ quản trị.',
  loginForcePrompt: (who: string) => `Máy này đang đăng nhập tài khoản ${who}. Đăng xuất tài khoản đó và đăng nhập tài khoản của bạn?`,
  loginForceButton: 'Đăng xuất tài khoản kia và đăng nhập',
  loginSkipDev: 'Bỏ qua, dùng khóa API riêng (chế độ phát triển)',
  accountPlan: 'Gói',
  accountTrial: 'dùng thử',
  accountUntil: (date: string, days: number) => `hết hạn ${date} (còn ${days} ngày)`,
  accountExpired: 'Gói đã hết hạn: liên hệ PatternPilot để gia hạn.',
  accountUnverified: 'Email chưa được xác minh.',
  accountLocked: 'Tài khoản đang bị khoá: liên hệ PatternPilot.',
  accountQuota: (remaining: number, quota: number) => `Lượt AI còn ${remaining}/${quota}`,
  accountOffline: 'Mất kết nối máy chủ, đang hiện thông tin lần trước.',
  accountRenew: 'Gia hạn',
  logout: 'Đăng xuất',
  logoutConfirm: 'Đăng xuất khỏi PatternPilot trên máy này?',
  accountDevBypass: 'Chế độ phát triển: đang dùng khóa API riêng, không qua máy chủ PatternPilot.',
  accountDevLogin: 'Đăng nhập',
  cloudflareAccount: 'Cloudflare Account ID',
  externalIntro: 'Ứng dụng này tự nạp máy chủ MCP Optitex, nên bạn chat trong ứng dụng đó, không cần khóa API ở đây.',
  claudeDesktopSteps: [
    'Mở Claude Desktop → Settings → Developer → Edit Config.',
    'Thêm mục "mcpServers" dưới đây vào file (giữ nguyên phần còn lại), rồi lưu.',
    'Thoát hẳn Claude Desktop (Quit ở khay hệ thống) và mở lại.'
  ],
  chatgptAppSteps: [
    'Theo tài liệu OpenAI, ứng dụng ChatGPT trên máy tính dùng chung cấu hình MCP với Codex (~/.codex/config.toml).',
    'Thêm đoạn dưới đây vào file đó, rồi khởi động lại ChatGPT.',
    'Chưa được kiểm chứng: nếu ChatGPT không nhận máy chủ cục bộ, hãy dùng ChatGPT API ở trên.'
  ],
  copySnippet: 'Sao chép',
  copied: 'Đã sao chép',
  model: 'Model',
  baseUrl: 'Base URL (để trống = mặc định)',
  apiKey: 'Khóa API',
  apiKeyStored: 'Đã lưu khóa (mã hóa trên máy này)',
  apiKeyEnv: 'Đang dùng khóa từ biến môi trường',
  apiKeyNone: 'Chưa có khóa',
  apiKeyPlaceholder: 'Dán khóa mới để lưu',
  removeKey: 'Xóa khóa đã lưu',
  save: 'Lưu',
  saved: 'Đã lưu',
  reset: 'Mặc định',
  byol: 'Ứng dụng dùng bản quyền Optitex của bạn (BYOL). Không kèm theo hay chỉnh sửa tệp Optitex nào.'
}

export type Dict = typeof vi

const en: Dict = {
  appTitle: 'PatternPilot',
  tabChat: 'Chat',
  tabSettings: 'Settings',
  optitex: 'Optitex 25',
  detected: 'Detected',
  notDetected: 'Not found',
  mcp: 'MCP server',
  mcpConnected: 'Connected',
  mcpConnecting: 'Connecting…',
  mcpError: 'Error',
  mcpStopped: 'Not running',
  pdsCommands: 'PDS commands',
  markerCommands: 'Marker commands',
  windows: 'Open windows',
  noWindows: 'No PDS/Marker window open',
  refresh: 'Refresh',
  reconnect: 'Reconnect',
  placeholder: 'Type a request, e.g. Find the command that saves a marker…',
  send: 'Send',
  stop: 'Stop',
  newChat: 'New task',
  tabTasks: 'Tasks',
  tabAccount: 'Account',
  pageChatHint: 'Tell Optitex PDS and Marker what to do, in plain words',
  connection: 'Connection',
  theme: 'Theme',
  themeSystem: 'Use Windows setting',
  themeLight: 'Light',
  themeDark: 'Dark',
  appearance: 'Appearance',
  accountDevice: 'This PC',
  accountEmail: 'Email',
  accountCompany: 'Company',
  accountUsage: (used: number, quota: number) => `${used} of ${quota} AI uses this month`,
  guideHelp: 'Guide',
  guideNext: 'Next',
  guideBack: 'Back',
  guideSkip: 'Skip',
  guideDone: 'Start',
  guideOpenSettings: 'Open Settings',
  guideStep: (i: number, n: number) => `Step ${i}/${n}`,
  guideSteps: [
    { title: 'Welcome to PatternPilot', body: 'PatternPilot lets you edit patterns in Optitex 25 in plain words, for example “lengthen the front by 3 cm”. The next steps show you how to start.' },
    { title: '1. Account and plan', body: 'You are signed in with your PatternPilot account. The account line at the top shows your plan, its end date and the AI uses left this month. AI is included in the plan; no API key is needed. The account works on this PC only.' },
    { title: '2. Check the connection', body: 'The status bar should show “MCP server: Connected” and “Optitex 25: Detected”, with the PDS and Marker command counts. If not, press “Reconnect” or check the Optitex paths in Settings.', settings: true },
    { title: '3. Open a pattern file', body: 'Drag a .pds file (for example a jeans pattern) into the window. Quick buttons appear: Read specs, Lengthen 3 cm, Widen… Press “Read specs” first so the app knows each piece’s size.' },
    { title: '4. Ask and approve', body: 'Type your request in the chat box and press Enter. Before Optitex really runs, the app always shows a plan card: steps, sizes before/after, the new file. Nothing runs until you press Approve. The original file is never overwritten.' },
    { title: '5. Reopen earlier tasks', body: 'Each conversation is saved as a task on this PC. Press “Tasks” to reopen, rename or delete one; “+ New task” starts something new. Press “?” to see this guide again.' }
  ],
  tasksTitle: 'Design tasks',
  tasksEmpty: 'No tasks yet. Send a first message to create one.',
  taskOpen: 'Open',
  taskRename: 'Rename',
  taskSave: 'Save',
  taskCancel: 'Cancel',
  taskDelete: 'Delete',
  taskCurrent: 'open',
  taskDeleteConfirm: (title: string) => `Delete task “${title}”? This cannot be undone.`,
  taskBusy: 'A request is running. Wait for it or press Stop first.',
  contextReset: 'This task was made with another model, so the AI starts a fresh context. The earlier messages are still shown above.',
  thinking: 'Working…',
  emptyChat: 'Describe what you want to do in Optitex PDS or Marker. Anything that changes files or the screen needs your approval first.',
  approvalTitleBatch: 'Approve batch run',
  approvalTitleLive: 'Approve UI action',
  approvalTitlePattern: 'Approve: Optitex will do the following',
  approvalOutput: 'New file',
  approvalPreview: 'Motif preview',
  approvalDetails: 'Technical details (script)',
  dropHint: 'Drop the PDS file here',
  patternOpen: 'Open pattern',
  patternNone: 'Drag a PDS file (for example a jeans pattern) into this window to start.',
  patternRemove: 'Remove file',
  patternBadType: 'Only .pds or .dsn files',
  quickRead: 'Read specs',
  quickScale: 'Copy +5%',
  quickLonger: 'Lengthen 3 cm',
  quickWider: 'Widen 2 cm',
  quickFlower: '10×10 flower on back pocket',
  quickCompare: (base: string) => `Compare with ${base}`,
  quickComparePrompt: (base: string, file: string) =>
    `Compare every piece of the new pattern ${file} with the base pattern ${base}: which pieces are the same, which changed and by how many cm, which were added or removed.`,
  patternBase: 'Base pattern',
  quickReadPrompt: 'Read the pattern specs of this file: list its pieces and sizes.',
  quickScalePrompt: 'Make a new PDS file from this pattern with every piece 5% bigger.',
  quickLongerPrompt: 'Make a new PDS file from this pattern with every piece 3 cm longer.',
  quickWiderPrompt: 'Make a new PDS file from this pattern with every piece 2 cm wider.',
  quickFlowerPrompt: 'Make a new PDS file from this pattern with a 10×10 cm flower in the middle of the back pocket.',
  planStep: (s: PlanStep): string => {
    switch (s.do) {
      case 'open': return `Open ${s.file} (the source file is not changed)`
      case 'read': return 'Export the pieces to a temporary file and read each piece name and size'
      case 'read_dxf': return `Read ${s.file}`
      case 'size': return `Switch to size ${s.size}`
      case 'scale': return `${(s.percent ?? 0) >= 0 ? 'Enlarge' : 'Shrink'} every piece by ${Math.abs(s.percent ?? 0)}%`
      case 'motif': return `Draw a ${s.width_cm}×${s.height_cm} cm ${s.shape} in the middle of piece “${s.piece}”`
      case 'resize': return resizeEn(s)
      case 'save': return s.folder ? `Save as the new file ${s.file} in ${s.folder}` : `Save as the new file ${s.file}`
    }
  },
  approvalApp: 'Application',
  approvalScript: 'Script to run',
  approvalCommand: 'Command line',
  approvalWarnings: 'Warnings',
  approve: 'Approve and run',
  reject: 'Reject',
  approved: 'Approved',
  rejected: 'Rejected',
  toolOk: 'done',
  toolError: 'error',
  toolWaiting: 'waiting for your approval',
  logs: 'Execution log',
  clear: 'Clear',
  noApiKey: 'No API key for this provider. Add one in Settings, or set its environment variable.',
  noModel: 'No model set. Enter a model name in Settings.',
  noAccountId: 'No Cloudflare Account ID. Enter it in Settings.',
  externalProvider: 'The selected provider is a separate app (Claude Desktop / ChatGPT). Chat in that app, or pick an API in Settings.',
  cancelled: 'Stopped.',
  language: 'Language',
  sectionOptitex: 'Optitex 25',
  sectionServer: 'MCP server (Python)',
  sectionLlm: 'AI model',
  appDir: 'Optitex App folder',
  sbcDir: 'ScriptBuilder folder (.sbc)',
  runner: 'Batch runner',
  runnerAuto: 'PDS.exe / Mark.exe /s (recommended)',
  runnerShell: 'shell.exe',
  shellArgs: 'shell.exe arguments ({script} = .btf path)',
  pythonPath: 'Python',
  serverDir: 'mcp-server folder',
  provider: 'Provider',
  providers: {
    anthropic: 'Claude API (Anthropic)',
    'claude-desktop': 'Claude Desktop (app)',
    openai: 'ChatGPT API (OpenAI)',
    'chatgpt-app': 'ChatGPT (app)',
    gemini: 'Gemini API (Google)',
    cloudflare: 'Cloudflare Workers AI',
    patternpilot: 'PatternPilot'
  },
  providerNotes: {
    anthropic: 'Key from console.anthropic.com, or the ANTHROPIC_API_KEY environment variable.',
    'claude-desktop': '',
    openai: 'Key from platform.openai.com, or OPENAI_API_KEY. Change Base URL for another OpenAI-compatible server.',
    'chatgpt-app': '',
    gemini: 'Key from Google AI Studio, or GEMINI_API_KEY. Enter a Gemini model name available to your account.',
    cloudflare: 'API token with Workers AI access, or CLOUDFLARE_API_TOKEN. Pick a model marked "Function calling" in the Workers AI catalog.',
    patternpilot: ''
  },
  loginTitle: 'Sign in to PatternPilot',
  loginIntro: 'Sign in with your PatternPilot account. Each account works on one PC; the first sign-in ties it to this PC.',
  loginEmail: 'Email',
  loginPassword: 'Password',
  loginButton: 'Sign in',
  loginBusy: 'Signing in…',
  loginRegister: 'No account yet? Register for a trial',
  loginNoAccount: 'No account yet? Register on the PatternPilot website or contact support.',
  loginForcePrompt: (who: string) => `This PC is signed in as ${who}. Sign that account out and sign in with yours?`,
  loginForceButton: 'Sign the other account out and sign in',
  loginSkipDev: 'Skip, use my own API key (developer mode)',
  accountPlan: 'Plan',
  accountTrial: 'trial',
  accountUntil: (date: string, days: number) => `ends ${date} (${days} days left)`,
  accountExpired: 'The plan has expired: contact PatternPilot to renew.',
  accountUnverified: 'The email is not verified yet.',
  accountLocked: 'The account is locked: contact PatternPilot.',
  accountQuota: (remaining: number, quota: number) => `AI uses left ${remaining}/${quota}`,
  accountOffline: 'Cannot reach the server; showing the last known details.',
  accountRenew: 'Renew',
  logout: 'Sign out',
  logoutConfirm: 'Sign out of PatternPilot on this PC?',
  accountDevBypass: 'Developer mode: using your own API key, not the PatternPilot server.',
  accountDevLogin: 'Sign in',
  cloudflareAccount: 'Cloudflare Account ID',
  externalIntro: 'This app loads the Optitex MCP server itself, so you chat there; no API key is needed here.',
  claudeDesktopSteps: [
    'Open Claude Desktop → Settings → Developer → Edit Config.',
    'Add the "mcpServers" entry below to that file (keep the rest), then save.',
    'Quit Claude Desktop fully (tray → Quit) and open it again.'
  ],
  chatgptAppSteps: [
    'Per OpenAI docs, the ChatGPT desktop app shares MCP configuration with Codex (~/.codex/config.toml).',
    'Add the snippet below to that file, then restart ChatGPT.',
    'Not verified: if ChatGPT does not load local servers, use ChatGPT API above.'
  ],
  copySnippet: 'Copy',
  copied: 'Copied',
  model: 'Model',
  baseUrl: 'Base URL (empty = default)',
  apiKey: 'API key',
  apiKeyStored: 'Key saved (encrypted on this PC)',
  apiKeyEnv: 'Using the key from the environment',
  apiKeyNone: 'No key',
  apiKeyPlaceholder: 'Paste a new key to save it',
  removeKey: 'Remove saved key',
  save: 'Save',
  saved: 'Saved',
  reset: 'Defaults',
  byol: 'Uses your own Optitex license (BYOL). No Optitex files are bundled or modified.'
}

export const dictionaries: Record<Lang, Dict> = { vi, en }

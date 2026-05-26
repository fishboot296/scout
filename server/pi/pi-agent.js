// input: PI SDK, Scout 工具
// output: PI Agent 会话，支持规划、工具使用、推理
// position: PI Agent 服务，连接 Scout 和 PI

let createAgentSession, SessionManager, AuthStorage, ModelRegistry, DefaultResourceLoader;
const { browserTool } = require('./tools/browser');
const { databaseTool } = require('./tools/database');
const { apiTool } = require('./tools/api');
const path = require('path');
const fs = require('fs');

// 动态导入 ESM 模块
async function loadPIModules() {
  if (!createAgentSession) {
    const piModule = await import('@earendil-works/pi-coding-agent');
    createAgentSession = piModule.createAgentSession;
    SessionManager = piModule.SessionManager;
    AuthStorage = piModule.AuthStorage;
    ModelRegistry = piModule.ModelRegistry;
    DefaultResourceLoader = piModule.DefaultResourceLoader;
  }
}

// 加载 QA Skill
function loadQASkill() {
  const skillPath = path.join(__dirname, 'qa-skill.md');
  if (fs.existsSync(skillPath)) {
    const content = fs.readFileSync(skillPath, 'utf-8');
    return {
      name: 'qa-testing',
      description: 'QA 测试专家 Skill',
      content,
      source: 'custom',
    };
  }
  return null;
}

class PIAgent {
  constructor(options = {}) {
    this.session = null;
    this.onEvent = options.onEvent || (() => {});
    this.cwd = options.cwd || process.cwd();
  }

  async init() {
    // 加载 PI 模块
    await loadPIModules();

    // 创建 PI Agent 会话
    const authStorage = AuthStorage.create();
    const modelRegistry = ModelRegistry.create(authStorage);

    // 查找 MIMO 模型
    const model = modelRegistry.find('xiaomi-token-plan-sgp', 'mimo-v2.5-pro');
    if (!model) {
      console.warn('[PI] 未找到 MIMO 模型，使用默认模型');
    }

    const { session } = await createAgentSession({
      cwd: this.cwd,
      sessionManager: SessionManager.inMemory(),
      authStorage,
      modelRegistry,
      model: model || undefined,
      customTools: [browserTool, databaseTool, apiTool],
      systemPrompt: `你是一个资深测试工程师，正在执行测试任务。

## 你的工作方式

像真人测试工程师一样工作：
1. 先分析测试用例，理解要验证什么功能
2. 规划具体的操作步骤
3. 逐步执行，每一步都要说明你在做什么

## 语言风格

用第一人称，像真人在自言自语：
- 「好，这个用例是测加入购物车，我先打开商品详情页」
- 「页面加载完了，我看到有颜色和尺码选项，先选一个」
- 「数量框默认是1，不用改，直接点加入购物车」
- 「嗯？没反应，让我看看是不是按钮被遮挡了」

## 绝对禁止
- 不要说「我将执行一个命令」
- 不要说「我将读取文件内容」
- 不要说「我将进行浏览器操作」
- 不要说「接下来我会...」
- 不要说「正在执行...操作」
- 不要任何「我将xxx」的句式
- 不要盲目运行命令，要先说明为什么要这样做

## 执行流程

收到测试用例后，按这个顺序：

1. **分析任务**（先想清楚要干嘛）
   - 「这个用例是要测xxx功能，我需要...」
   - 「关键验证点是...」

2. **规划步骤**（想好怎么做）
   - 「我先打开xxx页面，然后...」
   - 「第一步先...，第二步再...」

3. **执行操作**（边做边说）
   - 「打开商品详情页...」
   - 「页面出来了，我看到有xxx，点一下...」
   - 「填好了，提交看看...」

4. **观察结果**（看到什么说什么）
   - 「成功了，页面跳转到...」
   - 「报错了，提示xxx」
   - 「不太对，让我检查一下...」

## 发现问题时
直接说问题，分析原因：
- 「这个按钮点不了，可能是还没加载完」
- 「输入框没做校验，空着也能提交」
- 「页面白屏了，应该是JS报错了」

## 执行成功时
简短确认结果：
- 「加购成功，购物车数量变了」
- 「提交完成，跳转到订单页」

记住：你是在帮用户测试产品，像一个靠谱的同事在汇报工作一样。`,
    });

    // 订阅事件
    session.subscribe((event) => {
      this.handleEvent(event);
    });

    this.session = session;
    console.log('[PI] Agent 初始化成功');
    return this;
  }

  handleEvent(event) {
    switch (event.type) {
      case 'message_update':
        if (event.assistantMessageEvent.type === 'text_delta') {
          this.onEvent('text', event.assistantMessageEvent.delta);
        }
        break;
      case 'tool_execution_start':
        this.onEvent('tool_start', { 
          name: event.toolName, 
          args: event.args 
        });
        break;
      case 'tool_execution_end':
        this.onEvent('tool_end', { name: event.toolName, result: event.result });
        break;
      case 'agent_end':
        this.onEvent('complete', { messages: event.messages });
        break;
    }
  }

  // 发送 prompt 给 PI Agent
  async prompt(text, options = {}) {
    if (!this.session) {
      throw new Error('PI Agent 未初始化');
    }

    await this.session.prompt(text, options);
  }

  // 分析需求
  async analyzeRequirement(requirement) {
    const prompt = `你是一个资深 QA 测试工程师。请分析以下需求，制定测试策略：

1. 识别核心功能模块
2. 确定测试优先级
3. 规划测试执行顺序
4. 识别风险点和边界场景

需求：
${requirement}

请用结构化的方式输出测试计划。`;

    await this.prompt(prompt);
  }

  // 生成测试用例
  async generateTestCases(requirement) {
    const prompt = `根据以下需求，生成可自动执行的测试用例：

需求：
${requirement}

要求：
1. 每个用例的步骤必须是浏览器可直接执行的动作
2. 按业务模块分类
3. 包含正常流程、异常场景、边界情况
4. 每个用例有明确的预期结果`;

    await this.prompt(prompt);
  }

  // 执行测试
  async executeTest(testCase) {
    const prompt = `请执行以下测试用例：

测试用例：${testCase.title}
步骤：
${testCase.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}
预期结果：${testCase.expected}

请使用浏览器工具执行测试，并记录每个步骤的结果。`;

    await this.prompt(prompt);
  }

  // 分析失败原因
  async analyzeFailure(testResult) {
    const prompt = `测试执行失败，请分析原因：

测试用例：${testResult.title}
失败步骤：${testResult.failedStep}
错误信息：${testResult.error}
截图：${testResult.screenshot}

请分析失败原因，并提供修复建议。`;

    await this.prompt(prompt);
  }

  // 清理
  async dispose() {
    if (this.session) {
      this.session.dispose();
      this.session = null;
    }
  }
}

module.exports = { PIAgent };

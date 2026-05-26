// input: PI Agent 会话，测试用例数据，大脑知识
// output: 基于意图理解的智能测试执行
// position: 智能测试执行器，理解意图、检索知识、规划路径、自主执行

const { PIAgent } = require('../pi/pi-agent');
const { recallWithAssociations } = require('../brain/recall');
const path = require('path');
const os = require('os');

class PIEngineRunner {
  constructor(options = {}) {
    this.agent = null;
    this.reportId = options.reportId;
    this.reportDir = options.reportDir || path.join(os.tmpdir(), 'scout-reports');
    this.screenshotIndex = 0;
    this.stopped = false;
    // 文本缓冲：将流式片段合并成完整句子
    this._textBuffer = '';
    this._textFlushTimer = null;
    this._onLog = null;
  }

  // 刷新文本缓冲
  flushTextBuffer() {
    if (this._textBuffer.trim() && this._onLog) {
      this._onLog({ type: 'thinking', text: this._textBuffer.trim() });
      this._textBuffer = '';
    }
    if (this._textFlushTimer) {
      clearTimeout(this._textFlushTimer);
      this._textFlushTimer = null;
    }
  }

  // 停止执行
  async stop() {
    console.log('[PIEngineRunner] 正在停止执行...');
    this.stopped = true;
    
    // 刷新文本缓冲
    this.flushTextBuffer();
    
    // 1. 立即关闭浏览器
    try {
      const { closeBrowser } = require('../pi/tools/browser');
      await closeBrowser();
      console.log('[PIEngineRunner] 浏览器已关闭');
    } catch (e) {
      console.error('[PIEngineRunner] 关闭浏览器失败:', e);
    }
    
    // 2. 销毁 PI Agent
    if (this.agent) {
      try {
        await this.agent.dispose();
        this.agent = null;
        console.log('[PIEngineRunner] PI Agent 已销毁');
      } catch (e) {
        console.error('[PIEngineRunner] 销毁 PI Agent 失败:', e);
        this.agent = null;
      }
    }
  }

  // 兼容 EnhancedRunner 的 launch 接口
  async launch(onLog) {
    return this.init(onLog);
  }

  // 初始化 Scout Agent
  async init(onLog) {
    this._onLog = onLog;
    onLog({ type: 'system', text: '正在连接 Scout Agent...' });
    onLog({ type: 'system', text: '正在初始化 Scout Agent...' });

    this.agent = new PIAgent({
      cwd: process.cwd(),
      onEvent: (type, data) => {
        switch (type) {
          case 'text':
            // 累积文本，遇到句号/换行或超时时才输出
            if (data) {
              this._textBuffer += data;
              // 遇到完整句子时立即输出
              if (/[。！？\n.!?]$/.test(this._textBuffer.trim())) {
                this.flushTextBuffer();
              } else {
                // 否则 800ms 后超时输出
                if (this._textFlushTimer) clearTimeout(this._textFlushTimer);
                this._textFlushTimer = setTimeout(() => this.flushTextBuffer(), 800);
              }
            }
            break;
          case 'tool_start':
            // 工具执行前，先刷新文本缓冲
            this.flushTextBuffer();
            // 根据工具类型和参数生成人性化的描述
            const startMsg = this.getToolStartMessage(data.name, data.args);
            onLog({ type: 'info', text: startMsg });
            break;
          case 'tool_end':
            if (data.result?.details?.error) {
              const errorMsg = this.getToolErrorMessage(data.name, data.result.details.error);
              onLog({ type: 'stderr', text: errorMsg });
            } else {
              this.flushTextBuffer();
              const successMsg = this.getToolSuccessMessage(data.name, data.result);
              onLog({ type: 'success', text: successMsg });
            }
            break;
        }
      }
    });

    await this.agent.init();
    onLog({ type: 'success', text: 'Scout Agent 已就绪' });
  }

  // 获取工具开始执行时的人性化描述
  getToolStartMessage(toolName, args) {
    // 根据工具类型和参数生成具体的描述
    switch (toolName) {
      case 'navigate':
        return `打开 ${args?.target || '页面'}...`;
      case 'click':
        return `点一下 ${args?.target || '这个元素'}`;
      case 'fill':
        return `在 ${args?.target || '输入框'} 里填 ${args?.value || '点东西'}`;
      case 'screenshot':
        return '截个图留证';
      case 'get_snapshot':
        return '看看页面上都有啥';
      case 'wait':
        return `等 ${args?.target || '元素'} 加载出来`;
      case 'scroll':
        return '往下翻翻，看看下面的内容';
      case 'bash':
        // 显示具体的命令
        const cmd = args?.target || args?.command || '';
        if (cmd) {
          // 截取命令的前30个字符
          const shortCmd = cmd.length > 30 ? cmd.substring(0, 30) + '...' : cmd;
          return `跑一下: ${shortCmd}`;
        }
        return '跑个命令';
      case 'read':
        return `看看 ${args?.target || '这个文件'}`;
      case 'write':
        return `写入 ${args?.target || '文件'}`;
      default:
        return `执行 ${toolName}`;
    }
  }

  // 获取工具执行成功时的人性化描述
  getToolSuccessMessage(toolName, result) {
    switch (toolName) {
      case 'navigate':
        return '页面打开了';
      case 'click':
        return '点完了';
      case 'fill':
        return '填好了';
      case 'screenshot':
        return '截图存好了';
      case 'get_snapshot':
        return '看到了页面结构';
      case 'wait':
        return '加载完了';
      case 'scroll':
        return '翻完了';
      case 'bash':
        return '跑完了';
      case 'read':
        return '看完了';
      case 'write':
        return '写进去了';
      default:
        return `${toolName} 搞定`;
    }
  }

  // 获取工具执行失败时的人性化描述
  getToolErrorMessage(toolName, error) {
    const messages = {
      'navigate': '页面打不开',
      'click': '点不了，找不到这个元素',
      'fill': '填不进去',
      'screenshot': '截图失败了',
      'get_snapshot': '看不了页面结构',
      'wait': '等太久了，超时了',
      'scroll': '翻不动',
      'bash': '命令跑挂了',
      'read': '文件读不了',
      'write': '写不进去'
    };
    const baseMsg = messages[toolName] || `${toolName} 出问题了`;
    return `${baseMsg}：${error}`;
  }

  // 执行单个测试用例
  async executeTestCase(testCase, onLog) {
    // 检查是否被停止
    if (this.stopped) {
      throw new Error('用户已停止执行');
    }
    
    const startTime = Date.now();

    onLog({ type: 'system', text: `--- 开始执行: ${testCase.title} ---` });

    try {
      // ===== 阶段 1: 意图分析 + 知识检索 =====
      onLog({ type: 'thinking', text: '正在理解测试意图并检索相关知识...' });
      const knowledge = this.retrieveKnowledge(testCase);
      if (knowledge.fragments.length > 0) {
        onLog({ type: 'info', text: `从大脑找到 ${knowledge.fragments.length} 条相关知识` });
        if (knowledge.urls.length > 0) {
          onLog({ type: 'info', text: `相关 URL: ${knowledge.urls.join(', ')}` });
        }
        if (knowledge.accounts.length > 0) {
          onLog({ type: 'info', text: `找到账号信息` });
        }
      } else {
        onLog({ type: 'info', text: '大脑中暂无相关知识，Scout Agent 将自主探索' });
      }

      // ===== 阶段 2: 让 Scout Agent 自主执行 =====
      onLog({ type: 'system', text: 'Scout Agent 开始自主执行...' });
      const result = await this.executeWithPIAgent(testCase, knowledge, onLog);

      return {
        status: result.success ? 'passed' : 'failed',
        steps: result.steps || [],
        errorMessage: result.error,
        durationMs: Date.now() - startTime
      };

    } catch (error) {
      onLog({ type: 'error', text: `执行失败: ${error.message}` });
      return {
        status: 'failed',
        steps: [],
        errorMessage: error.message,
        durationMs: Date.now() - startTime
      };
    }
  }

  // 从大脑检索知识
  retrieveKnowledge(testCase) {
    const query = [
      testCase.title,
      testCase.category,
      ...(testCase.steps || [])
    ].filter(Boolean).join(' ');

    const fragments = recallWithAssociations(query, { limit: 10 });

    const urls = [];
    const accounts = [];
    const tips = [];

    fragments.forEach(f => {
      const content = f.content;
      // 提取 URL
      const urlMatch = content.match(/https?:\/\/[^\s，。、；]+/);
      if (urlMatch) urls.push(urlMatch[0]);
      // 提取账号信息
      if (/(账号|密码|登录|用户名|管理员)/i.test(content)) accounts.push(content);
      // 提取操作提示
      if (/(注意|提示|技巧|方法|步骤|先|然后|最后)/i.test(content)) tips.push(content);
    });

    return {
      fragments,
      urls: [...new Set(urls)],
      accounts,
      tips,
      raw: fragments.map(f => f.content).join('\n')
    };
  }

  // 让 PI Agent 自主执行
  async executeWithPIAgent(testCase, knowledge, onLog) {
    const steps = [];

    // 检查是否被停止
    if (this.stopped) {
      throw new Error('用户已停止执行');
    }

    // 构建给 Scout Agent 的 prompt
    const prompt = this.buildPrompt(testCase, knowledge);

    try {
      // 让 Scout Agent 自主执行整个任务
      await this.agent.prompt(prompt);

      // 刷新剩余的文本缓冲
      this.flushTextBuffer();

      // 检查是否被停止
      if (this.stopped) {
        throw new Error('用户已停止执行');
      }

      // 截图记录最终状态
      await this.takeScreenshot('final');

      return { success: true, steps };
    } catch (error) {
      if (!this.stopped) {
        await this.takeScreenshot('error');
      }
      return { success: false, error: error.message, steps };
    }
  }

  // 构建 PI Agent 的执行 prompt
  buildPrompt(testCase, knowledge) {
    let prompt = `你是一个资深测试工程师，现在要执行以下测试任务。

请像真人一样工作：先分析任务，再规划步骤，然后逐步执行，边做边说。

【测试任务】
${testCase.title}

【测试步骤】
${testCase.steps?.map((s, i) => `${i + 1}. ${s}`).join('\n') || '无具体步骤'}

【预期结果】
${testCase.expected || '操作成功完成'}

`;

    // 添加大脑知识
    if (knowledge.raw) {
      prompt += `【大脑知识】
${knowledge.raw}

`;
    }

    if (knowledge.urls.length > 0) {
      prompt += `【可用 URL】
${knowledge.urls.join('\n')}

`;
    }

    if (knowledge.accounts.length > 0) {
      prompt += `【账号信息】
${knowledge.accounts.join('\n')}

`;
    }

    if (knowledge.tips.length > 0) {
      prompt += `【操作提示】
${knowledge.tips.join('\n')}

`;
    }

    prompt += `【执行要求】

1. 先用1-2句话说明这个用例要测什么，关键验证点是什么
2. 规划具体的操作步骤（用什么URL、点什么按钮、填什么内容）
3. 逐步执行，每一步都要说明：
   - 你在做什么
   - 你看到了什么
   - 为什么要这样做
4. 如果遇到问题，说明你的判断和尝试
5. 最后确认测试结果

【示例】
「这个用例是测加入购物车功能。关键是要验证选完规格、填完数量后，能成功加购。

我先打开商品详情页... 页面加载完了，我看到有颜色和尺码的选项，还有数量输入框。

先选个颜色... 选好了。再选尺码... 也选好了。数量默认是1，不用改。

现在点加入购物车... 点完了，页面提示“已加入购物车”，右上角购物车数量也变了。测试通过。」

好，请开始执行。`; 

    return prompt;
  }

  // 截图
  async takeScreenshot(label = 'screenshot') {
    this.screenshotIndex++;
    try {
      await this.agent.prompt(`请截取当前页面的截图`);
      return { filename: `${label}_${this.screenshotIndex}` };
    } catch (e) {
      console.error('截图失败:', e);
      return null;
    }
  }

  // 关闭
  async close() {
    if (this.agent) {
      await this.agent.dispose();
      this.agent = null;
    }
  }
}

module.exports = { PIEngineRunner };

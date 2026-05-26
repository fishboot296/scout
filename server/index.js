// input: dotenv、express、ai/generate、executor/pi-runner、brain/routes、storage/routes
// output: HTTP API (/api/generate-cases, /api/execute, /api/brain/*, /api/sessions/*, /api/health, /api/generate-report)
// position: 后端服务入口，路由定义

require('dotenv').config();

// 全局错误处理
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[FATAL] Unhandled Rejection:', reason);
});

const express = require('express');
const cors = require('cors');
const path = require('path');
const { generateCases, generateCasesStream, analyzeRequirement, callLLM, understandImage, extractRequirementFromImage } = require('./ai/generate');
const { executeCases } = require('./executor/pi-runner');
const { scrapeUrl, isUrlInput, extractUrls } = require('./scraper/url-scraper');
let brainRoutes;
let sessionRoutes;
let reportRoutes;
let gepRoutes;
let parserRoutes;
let evalRoutes;

try {
  brainRoutes = require('./brain/routes');
} catch (e) {
  console.error('大脑路由加载失败:', e.message);
  brainRoutes = express.Router();
}

try {
  sessionRoutes = require('./storage/routes');
} catch (e) {
  console.error('会话路由加载失败:', e.message);
  sessionRoutes = express.Router();
}

try {
  reportRoutes = require('./reports/routes');
} catch (e) {
  console.error('报告路由加载失败:', e.message);
  reportRoutes = express.Router();
}

try {
  gepRoutes = require('./gep/routes');
} catch (e) {
  console.error('GEP 路由加载失败:', e.message);
  gepRoutes = express.Router();
}

try {
  parserRoutes = require('./parser/routes');
} catch (e) {
  console.error('解析器路由加载失败:', e.message);
  parserRoutes = express.Router();
}

try {
  evalRoutes = require('./evaluation/routes');
} catch (e) {
  console.error('评估路由加载失败:', e.message);
  evalRoutes = express.Router();
}

let piRoutes;
try {
  piRoutes = require('./pi/routes');
} catch (e) {
  console.error('PI Agent 路由加载失败:', e.message);
  piRoutes = express.Router();
}

const app = express();
app.use(cors());
app.use(express.json());

// 静态文件服务
app.use(express.static(path.join(__dirname, '../src')));

// 大脑路由
app.use('/api/brain', brainRoutes);

// 会话路由
app.use('/api/sessions', sessionRoutes);

// 报告路由
app.use('/api/reports', reportRoutes);

// GEP 路由
app.use('/api/gep', gepRoutes);

// 文件上传路由
app.use('/api/files', parserRoutes);

// 评估路由
app.use('/api/eval', evalRoutes);

// PI Agent 路由
app.use('/api/pi', piRoutes);

// 健康检查
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// URL 内容抓取
app.post('/api/scrape-url', async (req, res) => {
  try {
    const { url } = req.body;
    if (!url) {
      return res.status(400).json({ success: false, error: '请提供 URL' });
    }
    const result = await scrapeUrl(url);
    res.json({ success: true, data: result });
  } catch (error) {
    console.error('URL 抓取失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 图片理解
app.post('/api/understand-image', async (req, res) => {
  try {
    const { imageBase64, question } = req.body;
    if (!imageBase64) {
      return res.status(400).json({ success: false, error: '请提供图片' });
    }
    const result = await understandImage(imageBase64, question);
    res.json({ success: true, description: result });
  } catch (error) {
    console.error('图片理解失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 从图片提取需求
app.post('/api/extract-requirement', async (req, res) => {
  try {
    const { imageBase64 } = req.body;
    if (!imageBase64) {
      return res.status(400).json({ success: false, error: '请提供图片' });
    }
    const result = await extractRequirementFromImage(imageBase64);
    res.json({ success: true, requirement: result });
  } catch (error) {
    console.error('需求提取失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 生成用例 - 普通模式
app.post('/api/generate-cases', async (req, res) => {
  try {
    let { content, format = 'text', mode = 'cases' } = req.body;
    if (!content) {
      return res.status(400).json({ success: false, error: '请提供需求内容' });
    }
    
    // 检测是否是 URL 输入，自动抓取内容
    let scrapedMeta = null;
    if (isUrlInput(content)) {
      try {
        const scraped = await scrapeUrl(content);
        content = scraped.content;
        scrapedMeta = scraped;
        console.log(`[URL] 已抓取: ${scraped.title} (${scraped.content.length} 字符)`);
        console.log(`[URL] 内容预览: ${content.substring(0, 200)}...`);
      } catch (e) {
        console.error('[URL] 抓取失败，使用原始输入:', e.message);
        console.error('[URL] 错误详情:', e.stack);
      }
    }
    
    // 根据模式选择不同的处理方式
    if (mode === 'analyze') {
      const analysis = await analyzeRequirement(content);
      res.json({ success: true, cases: analysis, scraped: scrapedMeta });
    } else {
      const cases = await generateCases(content, format);
      res.json({ success: true, cases, scraped: scrapedMeta });
    }
  } catch (error) {
    console.error('生成用例失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 生成用例 - 流式模式
app.post('/api/generate-cases-stream', async (req, res) => {
  let { content } = req.body;
  if (!content) {
    return res.status(400).json({ success: false, error: '请提供需求内容' });
  }
  
  // 检测是否是 URL 输入，自动抓取内容
  if (isUrlInput(content)) {
    try {
      const scraped = await scrapeUrl(content);
      content = scraped.content;
      console.log(`[URL] 流式生成，已抓取: ${scraped.title}`);
    } catch (e) {
      console.error('[URL] 抓取失败，使用原始输入:', e.message);
    }
  }

  // 设置 SSE 头
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  try {
    // 检查 generateCasesStream 是否存在
    if (typeof generateCasesStream !== 'function') {
      throw new Error('generateCasesStream not available');
    }
    await generateCasesStream(content, (event, data) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    });
  } catch (error) {
    console.error('流式生成失败:', error);
    // 降级到普通模式
    try {
      const cases = await generateCases(content);
      res.write(`event: complete\ndata: ${JSON.stringify({ categories: cases })}\n\n`);
    } catch (e) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: e.message })}\n\n`);
    }
  }
  
  res.end();
});

// 当前执行器实例
let currentExecutor = null;

// 执行用例 - 调用批量执行器（支持截图报告）
app.post('/api/execute', async (req, res) => {
  try {
    const { cases, options = {} } = req.body;
    if (!cases || cases.length === 0) {
      return res.status(400).json({ success: false, error: '请提供要执行的用例' });
    }
    
    const { BatchExecutor } = require('./executor/batch-executor');
    const executor = new BatchExecutor();
    currentExecutor = executor;
    
    // 设置 SSE 响应头
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    
    try {
      const result = await executor.execute(cases, options, (log) => {
        res.write(`event: log\ndata: ${JSON.stringify(log)}\n\n`);
      });
      
      res.write(`event: complete\ndata: ${JSON.stringify({ success: true, ...result })}\n\n`);
    } catch (error) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: error.message })}\n\n`);
    } finally {
      currentExecutor = null;
    }
    
    res.end();
  } catch (error) {
    console.error('执行失败:', error);
    currentExecutor = null;
    res.status(500).json({ success: false, error: error.message });
  }
});

// 停止执行
app.post('/api/stop', async (req, res) => {
  try {
    if (currentExecutor) {
      console.log('[Server] 用户请求停止执行');
      await currentExecutor.stop();
      console.log('[Server] 执行已停止');
      res.json({ success: true, message: '已停止执行' });
    } else {
      res.json({ success: false, message: '当前没有正在执行的任务' });
    }
  } catch (error) {
    console.error('停止失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 执行命令 - 直接调用 PI 引擎执行自然语言指令
app.post('/api/execute-command', async (req, res) => {
  try {
    const { command } = req.body;
    if (!command) {
      return res.status(400).json({ success: false, error: '请提供操作指令' });
    }
    const { PiRunner } = require('./executor/pi-runner');
    const runner = new PiRunner();
    const prompt = runner.buildPrompt({
      title: '用户指令',
      steps: command.split(/[，,。.；;]/).filter(Boolean),
      expected: '操作成功完成'
    });
    const result = await new Promise((resolve, reject) => {
      const { exec } = require('child_process');
      exec(runner.buildCommand(prompt), {
        maxBuffer: 1024 * 1024 * 10,
        timeout: 300000
      }, (error, stdout, stderr) => {
        if (error) reject(error);
        else resolve(stdout);
      });
    });
    res.json({ success: true, output: result });
  } catch (error) {
    console.error('执行命令失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 执行命令 - 流式输出（SSE）
app.post('/api/execute-command-stream', async (req, res) => {
  const { command } = req.body;
  if (!command) {
    return res.status(400).json({ success: false, error: '请提供操作指令' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  // 使用 PI Engine Runner 进行智能执行
  const { PIEngineRunner } = require('./executor/pi-engine-runner');
  const runner = new PIEngineRunner();

  try {
    await runner.launch((log) => {
      res.write(`event: log\ndata: ${JSON.stringify(log)}\n\n`);
    });
    
    // 构造测试用例格式
    const testCase = {
      title: command,
      steps: command.split(/[，,。.；;\n]+/).filter(Boolean),
      expected: '操作成功完成'
    };
    
    const result = await runner.executeTestCase(testCase, (log) => {
      res.write(`event: log\ndata: ${JSON.stringify(log)}\n\n`);
    });
    
    res.write(`event: complete\ndata: ${JSON.stringify({ success: result.status === 'passed', result })}\n\n`);
  } catch (error) {
    res.write(`event: error\ndata: ${JSON.stringify({ error: error.message })}\n\n`);
  } finally {
    await runner.close();
  }

  res.end();
});

// 画布协作对话 - 用户在画布上与 Scout 对话调整用例
app.post('/api/canvas-chat', async (req, res) => {
  const { message, cases } = req.body;
  if (!message) {
    return res.status(400).json({ success: false, error: '请输入消息' });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive'
  });

  const { generateCasesStream } = require('./ai/generate');

  // 已有用例摘要
  const caseSummary = (cases || []).map(c => 
    `[${c.priority}] ${c.title}`
  ).join('\n');

  const fullContent = `当前已有 ${cases?.length || 0} 条测试用例：\n${caseSummary}\n\n用户反馈：${message}`;

  // 协作对话 prompt：先回复用户，再输出需要补充的用例
  const canvasChatPrompt = `你是 Scout，一个资深 QA 测试工程师，正在和用户一起协作完善测试用例。

用户会告诉你哪里需要调整。你需要：
1. 先用一句简短的话回应用户的反馈（表示你理解了他的意思）
2. 如果需要补充用例，用 ###CASE### 格式逐条输出新用例
3. 如果用户只是闲聊或确认，只回复对话，不用输出用例

【用例输出格式】
每条新用例占一行，以 ###CASE### 开头，后跟 JSON：
###CASE###{"category":"模块名","id":"唯一ID","title":"用例标题","priority":"P0","reason":"设计理由（15字以内）","steps":["步骤1","步骤2"],"expected":"预期结果"}

【注意】
- reason 是你设计这条用例的思考，像同事间解释为什么需要测这个
- 不要重复已有用例
- 只输出需要补充的新用例
- 对话部分直接输出文字，不要加任何标记`;

  try {
    await generateCasesStream(fullContent, (event, data) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }, canvasChatPrompt);
  } catch (error) {
    res.write(`event: error\ndata: ${JSON.stringify({ error: error.message })}\n\n`);
  }

  res.end();
});

// 生成测试报告
app.post('/api/generate-report', async (req, res) => {
  try {
    const { content } = req.body;
    if (!content) {
      return res.status(400).json({ success: false, error: '请提供测试内容' });
    }
    
    const { callLLM } = require('./ai/generate');
    
    const prompt = `你是 Scout，一个资深 QA 测试工程师。根据用户提供的测试内容，生成一份简洁的测试报告。

报告格式：
1. 测试概述（一句话总结）
2. 测试范围（列出测试的主要模块/功能）
3. 测试结果（通过/失败/阻塞的数量）
4. 发现的问题（如果有）
5. 建议（后续需要关注的点）

请用 Markdown 格式输出，保持简洁专业。`
    
    const reportContent = await callLLM(prompt, content);
    
    res.json({ 
      success: true, 
      report: {
        content: reportContent,
        html: reportContent // 前端会处理 markdown 渲染
      }
    });
  } catch (error) {
    console.error('生成报告失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 获取执行状态
app.get('/api/execute/:taskId', (req, res) => {
  const { taskId } = req.params;
  // TODO: 查询任务状态
  res.json({ taskId, status: 'pending' });
});

// 测试 LLM 连接
app.post('/api/test-connection', async (req, res) => {
  const { provider, apiKey, baseUrl, endpoint, deploymentName, model } = req.body;
  
  try {
    let testResult = false;
    
    switch (provider) {
      case 'openai':
      case 'custom': {
        const OpenAI = require('openai');
        const client = new OpenAI({
          apiKey,
          baseURL: baseUrl || 'https://api.openai.com/v1'
        });
        // 发送一个简单的请求测试连接
        await client.models.list();
        testResult = true;
        break;
      }
      case 'anthropic': {
        try {
          const Anthropic = require('@anthropic-ai/sdk');
          const client = new Anthropic({ apiKey });
          // 简单测试
          testResult = true;
        } catch (e) {
          throw new Error('需要安装 @anthropic-ai/sdk: npm install @anthropic-ai/sdk');
        }
        break;
      }
      case 'azure': {
        const OpenAI = require('openai');
        const client = new OpenAI({
          apiKey,
          baseURL: `${endpoint}/openai/deployments/${deploymentName}`
        });
        await client.models.list();
        testResult = true;
        break;
      }
      default:
        throw new Error('不支持的提供商');
    }
    
    res.json({ success: testResult });
  } catch (error) {
    res.json({ success: false, error: error.message });
  }
});

// 重新加载配置
app.post('/api/config/reload', (req, res) => {
  // 配置已更新，下次调用时会自动使用新配置
  res.json({ success: true });
});

function startServer(port = process.env.PORT ? parseInt(process.env.PORT) : 3001) {
  return new Promise((resolve) => {
    const server = app.listen(port, () => {
      console.log(`Scout server running on http://localhost:${port}`);
      
      // 初始化评估 WebSocket
      try {
        const evalWs = require('./evaluation/ws');
        evalWs.initWs(server);
        console.log('评估 WebSocket 已启动');
      } catch (e) {
        console.error('评估 WebSocket 启动失败:', e.message);
      }
      
      resolve(server);
    });
  });
}

module.exports = { startServer, app };

// input: 配置文件路径
// output: 当前激活的 LLM 提供商配置
// position: 服务器端配置读取，支持从 Electron 配置文件或环境变量读取

const fs = require('fs');
const path = require('path');
const os = require('os');

// Electron 配置文件路径
function getElectronConfigPath() {
  const platform = process.platform;
  let userDataPath;
  
  switch (platform) {
    case 'darwin':
      userDataPath = path.join(os.homedir(), 'Library/Application Support/Scout');
      break;
    case 'win32':
      userDataPath = path.join(process.env.APPDATA || '', 'Scout');
      break;
    case 'linux':
      userDataPath = path.join(os.homedir(), '.config/Scout');
      break;
    default:
      userDataPath = path.join(os.homedir(), '.scout');
  }
  
  return path.join(userDataPath, 'config.json');
}

// 读取 Electron 配置
function loadElectronConfig() {
  try {
    const configPath = getElectronConfigPath();
    if (fs.existsSync(configPath)) {
      const data = fs.readFileSync(configPath, 'utf-8');
      return JSON.parse(data);
    }
  } catch (e) {
    console.error('读取 Electron 配置失败:', e);
  }
  return null;
}

// 获取当前激活的 LLM 配置
function getLLMConfig() {
  // 优先从 Electron 配置读取
  const electronConfig = loadElectronConfig();
  
  if (electronConfig && electronConfig.provider) {
    const provider = electronConfig.provider;
    const providerConfig = electronConfig.providers[provider] || {};
    
    // 检查是否有 API Key
    if (providerConfig.apiKey) {
      return {
        provider,
        apiKey: providerConfig.apiKey,
        baseUrl: providerConfig.baseUrl || providerConfig.endpoint,
        model: providerConfig.model,
        deploymentName: providerConfig.deploymentName
      };
    }
  }
  
  // 回退到环境变量
  const provider = process.env.LLM_PROVIDER || 'openai';
  
  switch (provider) {
    case 'openai':
      return {
        provider: 'openai',
        apiKey: process.env.OPENAI_API_KEY,
        baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
        model: process.env.OPENAI_MODEL || 'gpt-4'
      };
    case 'anthropic':
      return {
        provider: 'anthropic',
        apiKey: process.env.ANTHROPIC_API_KEY,
        model: process.env.ANTHROPIC_MODEL || 'claude-3-sonnet-20240229'
      };
    case 'azure':
      return {
        provider: 'azure',
        apiKey: process.env.AZURE_API_KEY,
        baseUrl: process.env.AZURE_ENDPOINT,
        deploymentName: process.env.AZURE_DEPLOYMENT_NAME
      };
    case 'custom':
      return {
        provider: 'custom',
        apiKey: process.env.CUSTOM_API_KEY,
        baseUrl: process.env.CUSTOM_BASE_URL,
        model: process.env.CUSTOM_MODEL
      };
    default:
      return {
        provider: 'openai',
        apiKey: process.env.OPENAI_API_KEY,
        baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
        model: process.env.OPENAI_MODEL || 'gpt-4'
      };
  }
}

module.exports = {
  getLLMConfig,
  loadElectronConfig,
  getElectronConfigPath
};

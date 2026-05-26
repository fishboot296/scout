// input: HTTP 请求
// output: 会话 API 响应
// position: 会话 API 路由

const express = require('express');
const router = express.Router();
const { createSession, getSessionById, getAllSessions, updateSession, deleteSession, getSessionStats } = require('./sessions');

/**
 * 创建会话
 */
router.post('/', (req, res) => {
  try {
    const data = req.body;
    
    if (!data.id) {
      data.id = 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    }
    
    const session = createSession(data);
    res.json({ success: true, session });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * 获取所有会话
 */
router.get('/', (req, res) => {
  try {
    const { limit = 50, offset = 0 } = req.query;
    const sessions = getAllSessions({ limit: parseInt(limit), offset: parseInt(offset) });
    res.json({ success: true, sessions });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * 获取单个会话
 */
router.get('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const session = getSessionById(id);
    
    if (!session) {
      return res.status(404).json({ error: '会话不存在' });
    }
    
    res.json({ success: true, session });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * 更新会话
 */
router.put('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    const session = updateSession(id, updates);
    res.json({ success: true, session });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * 删除会话
 */
router.delete('/:id', (req, res) => {
  try {
    const { id } = req.params;
    const result = deleteSession(id);
    res.json({ success: true, result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * 获取统计
 */
router.get('/stats/summary', (req, res) => {
  try {
    const stats = getSessionStats();
    res.json({ success: true, stats });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;

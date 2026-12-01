const crypto = require('crypto');
const express = require('express');
const cors = require('cors');

const { DATA_DIR, readDb, writeDb } = require('./store');
const {
  buildHierarchyTree,
  flattenHierarchyTree,
  buildRbxmxXml
} = require('./rbxmx');
const {
  searchToolboxAssets,
  getAssetDetailsAndThumbnail,
  publishModelToOpenCloud
} = require('./roblox');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(
  cors({
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
  })
);
app.options('*', cors());
app.use(express.json({ limit: '25mb' }));

app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'studio-server',
    dataDir: DATA_DIR
  });
});

// Đăng ký / Đăng nhập đơn giản, trả về userId để client lưu/tải dữ liệu
app.post('/api/auth/register', (req, res) => {
  const { username, password, displayName, robloxUserId } = req.body || {};
  if (!username) {
    return res.status(400).json({ error: 'Thiếu username.' });
  }

  const cleanUsername = String(username).trim().toLowerCase();
  const db = readDb();
  if (db.users.some((u) => u.username === cleanUsername)) {
    return res.status(409).json({ error: 'Username đã tồn tại.' });
  }

  const newUser = {
    id: `usr_${crypto.randomUUID()}`,
    username: cleanUsername,
    displayName: String(displayName || username).trim(),
    password: password ? String(password) : '',
    robloxUserId: robloxUserId ? String(robloxUserId).trim() : null,
    createdAt: new Date().toISOString()
  };

  db.users.push(newUser);
  writeDb(db);

  return res.status(201).json({
    token: newUser.id,
    user: newUser
  });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password, robloxUserId } = req.body || {};
  if (!username && !robloxUserId) {
    return res.status(400).json({ error: 'Thiếu username hoặc robloxUserId.' });
  }

  const db = readDb();
  const cleanUsername = username ? String(username).trim().toLowerCase() : '';
  let user = db.users.find(
    (u) => (cleanUsername && u.username === cleanUsername) || (robloxUserId && u.robloxUserId === String(robloxUserId))
  );

  if (!user && cleanUsername) {
    user = {
      id: `usr_${crypto.randomUUID()}`,
      username: cleanUsername,
      displayName: String(username).trim(),
      password: password ? String(password) : '',
      robloxUserId: robloxUserId ? String(robloxUserId).trim() : null,
      createdAt: new Date().toISOString()
    };
    db.users.push(user);
    writeDb(db);
  } else if (user && password && user.password && user.password !== String(password)) {
    return res.status(401).json({ error: 'Sai mật khẩu.' });
  }

  return res.json({
    token: user.id,
    user
  });
});

function getUserId(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return req.body?.userId || req.query?.userId || 'guest';
}

// Lưu & tải cây phân cấp cha-con
app.get('/api/projects', (req, res) => {
  const ownerId = getUserId(req);
  const db = readDb();
  const list = db.projects
    .filter((p) => p.ownerId === ownerId)
    .map((p) => ({
      id: p.id,
      name: p.name,
      nodeCount: Array.isArray(p.nodes) ? p.nodes.length : 0,
      updatedAt: p.updatedAt,
      createdAt: p.createdAt
    }));
  return res.json({ projects: list });
});

app.post('/api/projects', (req, res) => {
  const ownerId = getUserId(req);
  const { name, tree, nodes } = req.body || {};

  const flatNodes =
    Array.isArray(nodes) && nodes.length > 0
      ? nodes
      : flattenHierarchyTree(tree || []);
  const hierarchyTree =
    Array.isArray(tree) && tree.length > 0
      ? tree
      : buildHierarchyTree(flatNodes);

  const now = new Date().toISOString();
  const project = {
    id: `prj_${crypto.randomUUID()}`,
    ownerId,
    name: String(name || 'Untitled Studio Place').trim(),
    nodes: flatNodes,
    tree: hierarchyTree,
    createdAt: now,
    updatedAt: now
  };

  const db = readDb();
  db.projects.push(project);
  writeDb(db);

  return res.status(201).json({ project });
});

app.get('/api/projects/:id', (req, res) => {
  const db = readDb();
  const project = db.projects.find((p) => p.id === req.params.id);
  if (!project) {
    return res.status(404).json({ error: 'Không tìm thấy project.' });
  }

  const tree =
    Array.isArray(project.tree) && project.tree.length > 0
      ? project.tree
      : buildHierarchyTree(project.nodes || []);
  const nodes =
    Array.isArray(project.nodes) && project.nodes.length > 0
      ? project.nodes
      : flattenHierarchyTree(tree);

  return res.json({
    project: {
      id: project.id,
      name: project.name,
      nodes,
      tree,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt
    }
  });
});

app.put('/api/projects/:id', (req, res) => {
  const db = readDb();
  const idx = db.projects.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Không tìm thấy project.' });
  }

  const { name, tree, nodes } = req.body || {};
  const hasTree = Array.isArray(tree);
  const hasNodes = Array.isArray(nodes);

  const flatNodes = hasNodes
    ? nodes
    : hasTree
      ? flattenHierarchyTree(tree)
      : db.projects[idx].nodes;

  const hierarchyTree = hasTree
    ? tree
    : hasNodes
      ? buildHierarchyTree(nodes)
      : db.projects[idx].tree;

  db.projects[idx] = {
    ...db.projects[idx],
    name: name !== undefined ? String(name).trim() : db.projects[idx].name,
    nodes: flatNodes,
    tree: hierarchyTree,
    updatedAt: new Date().toISOString()
  };

  writeDb(db);
  return res.json({ project: db.projects[idx] });
});

app.delete('/api/projects/:id', (req, res) => {
  const db = readDb();
  const idx = db.projects.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    return res.status(404).json({ error: 'Không tìm thấy project.' });
  }
  db.projects.splice(idx, 1);
  writeDb(db);
  return res.json({ deleted: true, id: req.params.id });
});

// Proxy Toolbox tránh CORS
app.get('/api/toolbox/search', async (req, res) => {
  try {
    const { keyword, category, limit, cursor } = req.query;
    const result = await searchToolboxAssets({ keyword, category, limit, cursor });
    return res.json(result);
  } catch (err) {
    console.error('Lỗi Toolbox search:', err.response?.data || err.message);
    return res.status(502).json({ error: 'Không thể lấy dữ liệu Toolbox từ Roblox.' });
  }
});

app.get('/api/toolbox/assets/:assetId', async (req, res) => {
  try {
    const data = await getAssetDetailsAndThumbnail(req.params.assetId);
    return res.json(data);
  } catch (err) {
    console.error('Lỗi Toolbox asset detail:', err.response?.data || err.message);
    return res.status(400).json({ error: err.message || 'Lỗi lấy chi tiết asset.' });
  }
});

app.get('/api/toolbox/inventory', (req, res) => {
  const ownerId = getUserId(req);
  const db = readDb();
  return res.json({ items: db.savedToolbox.filter((i) => i.ownerId === ownerId) });
});

app.post('/api/toolbox/inventory', (req, res) => {
  const ownerId = getUserId(req);
  const { name, category = 'models', assetId = null, tree = null, nodes = null, thumbnailUrl = null } = req.body || {};
  const db = readDb();
  const item = {
    id: `inv_${crypto.randomUUID()}`,
    ownerId,
    name: String(name || `Saved_${assetId || 'Model'}`).trim(),
    category: String(category),
    assetId: assetId ? Number(assetId) : null,
    tree: Array.isArray(tree) ? tree : null,
    nodes: Array.isArray(nodes) ? nodes : null,
    thumbnailUrl: thumbnailUrl || null,
    createdAt: new Date().toISOString()
  };
  db.savedToolbox.push(item);
  writeDb(db);
  return res.status(201).json({ item });
});

// Xuất .rbxmx hoặc xuất thẳng lên Roblox bằng apiKey client gửi lên
app.post('/api/export/rbxmx', (req, res) => {
  try {
    const { projectId, modelName, tree, nodes } = req.body || {};
    let sourceTree = tree;
    let sourceNodes = nodes;
    let resolvedName = modelName || 'StudioExportModel';

    if (projectId && (!sourceTree || sourceTree.length === 0) && (!sourceNodes || sourceNodes.length === 0)) {
      const db = readDb();
      const prj = db.projects.find((p) => p.id === projectId);
      if (!prj) return res.status(404).json({ error: 'Không tìm thấy project.' });
      sourceTree = prj.tree;
      sourceNodes = prj.nodes;
      if (!modelName) resolvedName = prj.name;
    }

    const xml = buildRbxmxXml(
      sourceTree && sourceTree.length > 0 ? sourceTree : sourceNodes || [],
      resolvedName
    );
    const safeFileName = `${String(resolvedName).replace(/[^a-zA-Z0-9_-]/g, '_') || 'model'}.rbxmx`;

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    return res.status(200).send(xml);
  } catch (err) {
    return res.status(500).json({ error: 'Không thể tạo file .rbxmx.' });
  }
});

app.post('/api/export/roblox', async (req, res) => {
  try {
    const {
      apiKey,
      creatorId,
      creatorType = 'User',
      projectId,
      tree,
      nodes,
      displayName,
      description
    } = req.body || {};

    if (!apiKey || !String(apiKey).trim()) {
      return res.status(400).json({ error: 'Thiếu apiKey do client gửi lên.' });
    }
    if (!creatorId || !String(creatorId).trim()) {
      return res.status(400).json({ error: 'Thiếu creatorId.' });
    }

    let sourceTree = tree;
    let sourceNodes = nodes;
    let resolvedTitle = displayName || 'StudioExportModel';
    const resolvedDesc = description || 'Exported from Mobile Studio';

    if (projectId && (!sourceTree || sourceTree.length === 0) && (!sourceNodes || sourceNodes.length === 0)) {
      const db = readDb();
      const prj = db.projects.find((p) => p.id === projectId);
      if (!prj) return res.status(404).json({ error: 'Không tìm thấy project.' });
      sourceTree = prj.tree;
      sourceNodes = prj.nodes;
      if (!displayName) resolvedTitle = prj.name;
    }

    const rbxmxXml = buildRbxmxXml(
      sourceTree && sourceTree.length > 0 ? sourceTree : sourceNodes || [],
      resolvedTitle
    );

    const cloudResult = await publishModelToOpenCloud({
      apiKey: String(apiKey).trim(),
      creatorId: String(creatorId).trim(),
      creatorType,
      displayName: resolvedTitle,
      description: resolvedDesc,
      rbxmxXml
    });

    return res.json({
      success: true,
      openCloud: cloudResult
    });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Xuất lên Roblox thất bại.' });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server chạy trên cổng ${PORT} | DATA_DIR=${DATA_DIR}`);
});

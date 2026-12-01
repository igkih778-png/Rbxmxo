const axios = require('axios');

const CATALOG_SEARCH_URL = 'https://catalog.roblox.com/v1/search/items/details';
const DEVELOP_ASSETS_URL = 'https://develop.roblox.com/v1/assets';
const THUMBNAILS_URL = 'https://thumbnails.roblox.com/v1/assets';
const OPEN_CLOUD_ASSETS_URL = 'https://apis.roblox.com/assets/v1/assets';

const CATEGORY_SUBTYPE_MAP = {
  models: 10,
  meshes: 4,
  images: 13,
  audio: 3
};

async function searchToolboxAssets({ keyword = '', category = 'models', limit = 20, cursor = '' }) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const subType = CATEGORY_SUBTYPE_MAP[String(category).toLowerCase()] ?? 10;

  const params = {
    category: 'Toolbox',
    subcategory: subType,
    limit: safeLimit
  };
  if (keyword && String(keyword).trim()) {
    params.keyword = String(keyword).trim();
  }
  if (cursor && String(cursor).trim()) {
    params.cursor = String(cursor).trim();
  }

  const searchRes = await axios.get(CATALOG_SEARCH_URL, {
    params,
    timeout: 12000,
    headers: {
      'User-Agent': 'Mozilla/5.0'
    }
  });

  const items = Array.isArray(searchRes.data?.data) ? searchRes.data.data : [];
  const assetIds = items.map((it) => it.id).filter(Boolean);

  let thumbMap = new Map();
  if (assetIds.length > 0) {
    try {
      const thumbRes = await axios.get(THUMBNAILS_URL, {
        params: {
          assetIds: assetIds.join(','),
          size: '150x150',
          format: 'Png',
          isCircular: false
        },
        timeout: 10000
      });
      const thumbList = Array.isArray(thumbRes.data?.data) ? thumbRes.data.data : [];
      for (const t of thumbList) {
        if (t.targetId) {
          thumbMap.set(t.targetId, t.imageUrl || null);
        }
      }
    } catch {}
  }

  const formattedItems = items.map((it) => ({
    assetId: it.id,
    name: it.name || `Asset_${it.id}`,
    description: it.description || '',
    creatorName: it.creatorName || '',
    creatorType: it.creatorType || '',
    assetType: it.assetType || subType,
    price: it.price ?? 0,
    thumbnailUrl: thumbMap.get(it.id) || null
  }));

  return {
    items: formattedItems,
    nextPageCursor: searchRes.data?.nextPageCursor || null,
    previousPageCursor: searchRes.data?.previousPageCursor || null
  };
}

async function getAssetDetailsAndThumbnail(assetId) {
  const idNum = Number(assetId);
  if (!idNum || Number.isNaN(idNum)) {
    throw new Error('AssetId không hợp lệ.');
  }

  const [detailRes, thumbRes] = await Promise.allSettled([
    axios.get(`${DEVELOP_ASSETS_URL}/${idNum}`, { timeout: 10000 }),
    axios.get(THUMBNAILS_URL, {
      params: {
        assetIds: idNum,
        size: '420x420',
        format: 'Png',
        isCircular: false
      },
      timeout: 10000
    })
  ]);

  const detail = detailRes.status === 'fulfilled' ? detailRes.value.data : {};
  const thumbData =
    thumbRes.status === 'fulfilled' && Array.isArray(thumbRes.value.data?.data)
      ? thumbRes.value.data.data[0]
      : null;

  return {
    assetId: idNum,
    name: detail.Name || `Asset_${idNum}`,
    description: detail.Description || '',
    assetTypeId: detail.AssetTypeId || null,
    created: detail.Created || null,
    updated: detail.Updated || null,
    thumbnailUrl: thumbData?.imageUrl || null
  };
}

async function publishModelToOpenCloud({ apiKey, creatorId, creatorType = 'User', displayName, description, rbxmxXml }) {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('Thiếu apiKey do client gửi lên.');
  }
  const cleanCreatorId = String(creatorId || '').trim();
  if (!cleanCreatorId) {
    throw new Error('Thiếu creatorId (User ID hoặc Group ID).');
  }

  const normalizedType = String(creatorType).toLowerCase() === 'group' ? 'Group' : 'User';
  const creationContext = {
    creator:
      normalizedType === 'Group'
        ? { groupId: cleanCreatorId }
        : { userId: cleanCreatorId }
  };

  const payload = {
    assetType: 'Model',
    displayName: String(displayName || 'StudioExportModel').slice(0, 50),
    description: String(description || 'Exported from Mobile Studio').slice(0, 1000),
    creationContext
  };

  const formData = new FormData();
  formData.append('request', JSON.stringify(payload));
  const xmlBlob = new Blob([rbxmxXml], { type: 'application/xml' });
  formData.append('fileContent', xmlBlob, 'model.rbxmx');

  const response = await fetch(OPEN_CLOUD_ASSETS_URL, {
    method: 'POST',
    headers: {
      'x-api-key': cleanKey
    },
    body: formData
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const msg = data?.message || data?.error || `Open Cloud lỗi HTTP ${response.status}`;
    throw new Error(msg);
  }

  return data;
}

module.exports = {
  searchToolboxAssets,
  getAssetDetailsAndThumbnail,
  publishModelToOpenCloud
};

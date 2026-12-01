function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colorHexToRgbFloat(hex) {
  const clean = String(hex || '#A3A2A5').replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, 'A').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 163;
  const g = parseInt(full.slice(2, 4), 16) || 162;
  const b = parseInt(full.slice(4, 6), 16) || 165;
  return {
    r: Number((r / 255).toFixed(6)),
    g: Number((g / 255).toFixed(6)),
    b: Number((b / 255).toFixed(6))
  };
}

const MATERIAL_ENUM_MAP = {
  Plastic: 256,
  SmoothPlastic: 272,
  Wood: 512,
  WoodPlanks: 528,
  Slate: 800,
  Concrete: 816,
  CorrodedMetal: 1040,
  DiamondPlate: 1056,
  Foil: 1072,
  Grass: 1280,
  Ice: 1536,
  Marble: 784,
  Granite: 832,
  Brick: 848,
  Sand: 1296,
  Fabric: 1312,
  Metal: 1088,
  Neon: 288,
  Glass: 1568
};

function getMaterialEnum(material) {
  if (typeof material === 'number') return material;
  return MATERIAL_ENUM_MAP[String(material || 'Plastic')] ?? 256;
}

function getShapeEnum(shape) {
  const map = {
    Ball: 0,
    Cylinder: 1,
    Block: 2,
    Wedge: 3,
    CornerWedge: 4
  };
  return map[String(shape || 'Block')] ?? 2;
}

function toVec3(val, fallback = [0, 0, 0]) {
  if (Array.isArray(val) && val.length >= 3) {
    return [Number(val[0]) || 0, Number(val[1]) || 0, Number(val[2]) || 0];
  }
  if (val && typeof val === 'object') {
    return [Number(val.x) || 0, Number(val.y) || 0, Number(val.z) || 0];
  }
  return fallback;
}

function degToRad(deg) {
  return (Number(deg) || 0) * (Math.PI / 180);
}

function buildHierarchyTree(nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  const map = new Map();
  const roots = [];

  for (const raw of list) {
    if (!raw || !raw.id) continue;
    map.set(raw.id, {
      ...raw,
      children: Array.isArray(raw.children) ? [...raw.children] : []
    });
  }

  for (const node of map.values()) {
    if (node.parentId && map.has(node.parentId)) {
      const parent = map.get(node.parentId);
      if (!parent.children.some((c) => c.id === node.id)) {
        parent.children.push(node);
      }
    } else if (!node.parentId || node.parentId === 'Workspace' || node.parentId === 'root') {
      roots.push(node);
    }
  }

  if (roots.length === 0 && map.size > 0) {
    for (const node of map.values()) {
      if (!node.parentId || !map.has(node.parentId)) {
        roots.push(node);
      }
    }
  }

  return roots;
}

function flattenHierarchyTree(treeNodes, parentId = null, result = []) {
  const list = Array.isArray(treeNodes) ? treeNodes : [];
  for (const node of list) {
    if (!node || !node.id) continue;
    const { children, ...rest } = node;
    const effectiveParentId = node.parentId !== undefined ? node.parentId : parentId;
    result.push({
      ...rest,
      parentId: effectiveParentId
    });
    if (Array.isArray(children) && children.length > 0) {
      flattenHierarchyTree(children, node.id, result);
    }
  }
  return result;
}

function renderNodeToRbxmx(node, referentCounter) {
  const classNameRaw = String(node.className || 'Part');
  const isScript =
    classNameRaw === 'Script' ||
    classNameRaw === 'LocalScript' ||
    classNameRaw === 'ModuleScript';
  const isFolderOrModel = classNameRaw === 'Folder' || classNameRaw === 'Model';
  const isPartLike = !isScript && !isFolderOrModel;

  const robloxClass = isScript
    ? classNameRaw
    : classNameRaw === 'Folder'
      ? 'Folder'
      : classNameRaw === 'Model'
        ? 'Model'
        : 'Part';

  const referent = `RBX${referentCounter.value++}`;
  const name = escapeXml(node.name || robloxClass);

  const [px, py, pz] = toVec3(node.position, [0, 0, 0]);
  const [rx, ry, rz] = toVec3(node.rotation, [0, 0, 0]);
  const [sx, sy, sz] = toVec3(node.size, [4, 1, 2]);
  const color = colorHexToRgbFloat(node.color);
  const anchored = node.anchored !== undefined ? Boolean(node.anchored) : true;
  const transparency = Number(node.transparency ?? 0) || 0;
  const visible = node.visible !== undefined ? Boolean(node.visible) : true;
  const materialEnum = getMaterialEnum(node.material);
  const shapeEnum = getShapeEnum(node.shape);

  const cx = Math.cos(degToRad(rx)), sxRad = Math.sin(degToRad(rx));
  const cy = Math.cos(degToRad(ry)), syRad = Math.sin(degToRad(ry));
  const cz = Math.cos(degToRad(rz)), szRad = Math.sin(degToRad(rz));

  const r00 = cy * cz;
  const r01 = cz * sxRad * syRad - cx * szRad;
  const r02 = cx * cz * syRad + sxRad * szRad;
  const r10 = cy * szRad;
  const r11 = cx * cz + sxRad * syRad * szRad;
  const r12 = -cz * sxRad + cx * syRad * szRad;
  const r20 = -syRad;
  const r21 = cy * sxRad;
  const r22 = cx * cy;

  const propsLines = [`      <string name="Name">${name}</string>`];

  if (isPartLike) {
    propsLines.push(
      `      <bool name="Anchored">${anchored}</bool>`,
      `      <Vector3 name="size"><X>${sx}</X><Y>${sy}</Y><Z>${sz}</Z></Vector3>`,
      `      <CoordinateFrame name="CFrame">`,
      `        <X>${px}</X><Y>${py}</Y><Z>${pz}</Z>`,
      `        <R00>${r00}</R00><R01>${r01}</R01><R02>${r02}</R02>`,
      `        <R10>${r10}</R10><R11>${r11}</R11><R12>${r12}</R12>`,
      `        <R20>${r20}</R20><R21>${r21}</R21><R22>${r22}</R22>`,
      `      </CoordinateFrame>`,
      `      <Color3 name="Color"><R>${color.r}</R><G>${color.g}</G><B>${color.b}</B></Color3>`,
      `      <token name="Material">${materialEnum}</token>`,
      `      <float name="Transparency">${transparency}</float>`,
      `      <token name="shape">${shapeEnum}</token>`,
      `      <bool name="CanCollide">${visible}</bool>`
    );
  }

  if (isScript) {
    const safeCode = String(node.source || '-- Script exported from Studio').replace(/]]>/g, ']]]]><![CDATA[>');
    propsLines.push(`      <ProtectedString name="Source"><![CDATA[${safeCode}]]></ProtectedString>`);
  }

  const customMeta = {
    studioId: node.id,
    studioClassName: classNameRaw,
    customProps: node.customProps || {}
  };
  const metaJson = escapeXml(JSON.stringify(customMeta));

  const childrenXml = [];
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      childrenXml.push(renderNodeToRbxmx(child, referentCounter));
    }
  }

  const metaRef = `RBX${referentCounter.value++}`;
  childrenXml.push(
    [
      `    <Item class="StringValue" referent="${metaRef}">`,
      `      <Properties>`,
      `        <string name="Name">_StudioMeta</string>`,
      `        <string name="Value">${metaJson}</string>`,
      `      </Properties>`,
      `    </Item>`
    ].join('\n')
  );

  return [
    `    <Item class="${robloxClass}" referent="${referent}">`,
    `      <Properties>`,
    propsLines.join('\n'),
    `      </Properties>`,
    childrenXml.join('\n'),
    `    </Item>`
  ].join('\n');
}

function buildRbxmxXml(nodesOrTree, rootModelName = 'ExportedStudioModel') {
  const tree =
    Array.isArray(nodesOrTree) &&
    nodesOrTree.length > 0 &&
    Array.isArray(nodesOrTree[0].children)
      ? nodesOrTree
      : buildHierarchyTree(nodesOrTree);

  const counter = { value: 1 };
  const rootRef = `RBX${counter.value++}`;
  const childrenXml = tree.map((n) => renderNodeToRbxmx(n, counter)).join('\n');

  return [
    `<?xml version="1.0" encoding="utf-8"?>`,
    `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">`,
    `  <External>null</External>`,
    `  <External>nil</External>`,
    `  <Item class="Model" referent="${rootRef}">`,
    `    <Properties>`,
    `      <string name="Name">${escapeXml(rootModelName)}</string>`,
    `    </Properties>`,
    childrenXml,
    `  </Item>`,
    `</roblox>`
  ].join('\n');
}

module.exports = {
  buildHierarchyTree,
  flattenHierarchyTree,
  buildRbxmxXml
};

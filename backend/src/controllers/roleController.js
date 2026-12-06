import Role from '../models/Role.js';
const scope = req => ({ $or: [{ workspaceId: req.workspace._id }, { workspaceId: null }] });
export const getRoles = async (req, res, next) => {
  try {
    const roles = await Role.find(scope(req)).sort({ createdAt: 1 });
    const byName = new Map();
    for (const role of roles) if (!byName.has(role.name) || role.workspaceId) byName.set(role.name, role);
    res.json([...byName.values()]);
  } catch (error) { next(error); }
};
const values = (body, partial = false) => {
  const result = {};
  for (const [field, max] of [['name', 60], ['label', 80], ['description', 300], ['color', 7]]) {
    if (body[field] === undefined && partial) continue;
    const value = body[field] ?? (field === 'color' ? '#00E5FF' : field === 'label' ? body.name : '');
    if (typeof value !== 'string' || value.length > max || ((field === 'name' || field === 'label') && !value.trim())) throw new Error('Campos de función no válidos.');
    if (field === 'name' && !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Usa letras, números, guiones o guiones bajos para el identificador.');
    if (field === 'color' && !/^#[a-fA-F0-9]{6}$/.test(value)) throw new Error('Color no válido.');
    result[field] = value.trim();
  }
  return result;
};
export const createRole = async (req, res, next) => {
  try {
    const data = values(req.body);
    const role = await Role.create({ ...data, workspaceId: req.workspace._id });
    res.status(201).json(role);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Esa función ya existe en este espacio.' });
    if (error.name === 'Error') return res.status(400).json({ message: error.message }); next(error);
  }
};
export const updateRole = async (req, res, next) => {
  try {
    const role = await Role.findOne({ ...scope(req), _id: req.params.id });
    if (!role) return res.status(404).json({ message: 'Función no encontrada.' });
    const data = values(req.body, true); delete data.name;
    const updated = await Role.findOneAndUpdate({ workspaceId: req.workspace._id, name: role.name },
      { $set: { label: role.label, color: role.color, description: role.description, ...data } }, { upsert: true, new: true, runValidators: true });
    res.json(updated);
  } catch (error) { if (error.name === 'Error') return res.status(400).json({ message: error.message }); next(error); }
};

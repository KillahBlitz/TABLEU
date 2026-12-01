import { workspaceRoom } from './workspaceController.js';
import { workspaceFilter } from '../middlewares/workspaceMiddleware.js';
import Sitemap from '../models/Sitemap.js';
import { getIO } from '../socket.js';

export const getSitemap = async (req, res) => {
  try {
    const sitemap = await Sitemap.findOneAndUpdate(
      { ...workspaceFilter(req), key: 'main' },
      { $setOnInsert: { nodes: [], edges: [], library: [], viewport: { x: 0, y: 0, zoom: 1 } } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).populate('updatedBy', 'name email avatarColor');

    return res.json(sitemap);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

export const updateSitemap = async (req, res) => {
  try {
    const { nodes, edges, viewport, library } = req.body;

    let sitemap = await Sitemap.findOne({ ...workspaceFilter(req), key: 'main' });

    if (!sitemap) {
      sitemap = new Sitemap({ ...workspaceFilter(req), key: 'main' });
    }

    if (nodes !== undefined) {
      sitemap.nodes = nodes;
    }
    if (edges !== undefined) {
      sitemap.edges = edges;
    }
    if (viewport !== undefined) {
      sitemap.viewport = viewport;
    }
    if (library !== undefined) {
      sitemap.library = library;
    }

    sitemap.updatedBy = req.user._id;
    await sitemap.save();

    const populated = await Sitemap.findOne(workspaceFilter(req, { _id: sitemap._id }))
      .populate('updatedBy', 'name email avatarColor');

    return res.json(populated);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

export const uploadSitemapImage = async (req, res) => {
  try {
    const files = req.files || (req.file ? [req.file] : []);

    if (!files || files.length === 0) {
      return res.status(400).json({ message: 'No image file uploaded' });
    }

    const uploadedFiles = files.map((file) => ({
      filename: file.filename,
      originalName: file.originalname,
      mimetype: file.mimetype,
      size: file.size,
      url: `/api/sitemap/image/${file.filename}`
    }));

    return res.json({
      success: true,
      files: uploadedFiles,
      file: uploadedFiles[0]
    });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

export { getUploadFile as getSitemapImage } from './uploadController.js';

export const clearSitemap = async (req, res) => {
  try {
    let sitemap = await Sitemap.findOne({ ...workspaceFilter(req), key: 'main' });
    if (!sitemap) {
      sitemap = new Sitemap({ ...workspaceFilter(req), key: 'main' });
    }

    sitemap.nodes = [];
    sitemap.edges = [];
    sitemap.updatedBy = req.user._id;
    await sitemap.save();

    getIO()?.to(workspaceRoom(req.workspace._id)).emit('sitemap:updated', {
      nodes: [],
      edges: [],
      viewport: sitemap.viewport,
      updatedBy: req.user._id
    });

    return res.json({ message: 'Sitemap cleared successfully', sitemap });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
};

import path from 'node:path';
import { uploadDir as directory } from '../config/storage.js';
import Upload from '../models/Upload.js';
import { workspaceFilter } from '../middlewares/workspaceMiddleware.js';
import { setFileResponseHeaders } from '../services/fileResponse.js';

export const getUploadFile = async (req, res, next) => {
  try {
    const filename = req.params.filename;
    if (filename !== path.basename(filename) || !await Upload.exists(workspaceFilter(req, { filename }))) {
      return res.status(404).json({ message: 'Archivo no encontrado en esta área.' });
    }
    setFileResponseHeaders(res, filename);
    res.sendFile(filename, { root: directory, dotfiles: 'deny' }, error => {
      if (error && !res.headersSent) res.status(error.status || 500).json({ message: 'Archivo no disponible.' });
    });
  } catch (error) { next(error); }
};

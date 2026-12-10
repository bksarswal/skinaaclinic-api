import { Router } from 'express';
import { getOpenAPIDocument } from '../../config/openapi.js';

const DocsRouter = Router();

// Serve the OpenAPI specification as JSON
DocsRouter.get('/docs/openapi.json', (_req, res) => {
  const document = getOpenAPIDocument();
  res.json(document);
});

export default DocsRouter;

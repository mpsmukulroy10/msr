let serverModulePromise = null;

export default async function handler(req, res) {
  try {
    if (!serverModulePromise) {
      serverModulePromise = import('../server.js').catch((err) => {
        serverModulePromise = null;
        throw err;
      });
    }
    const serverMod = await serverModulePromise;
    const app = await serverMod.ensureServerInitialized();
    return app(req, res);
  } catch (err) {
    console.error('Serverless API handler error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Backend initialization failed',
        })
      );
    }
  }
}

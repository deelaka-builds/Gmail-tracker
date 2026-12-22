// Worker entry point. Only the handler is exported here: workerd treats every named export of the
// main module as an entrypoint, so helpers live in app.ts.
import app from './app';

export default app;

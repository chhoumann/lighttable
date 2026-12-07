import { createApp } from './src/app.js';
const app = createApp();
console.log(`webhook signing key when none is configured: ${app.webhookDispatcher.signingKey}`);

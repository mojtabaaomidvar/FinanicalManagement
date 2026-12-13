// Bind a temporary loopback port in this worktree, independent of any open manual preview.
process.env.KY038_TEST_MODE = 'embedded';
const { server } = await import('./serve-companion-preview.mjs');
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  process.env.KY038_TEST_PORT = String(server.address().port);
  await import('./check-companion.mjs');
  await import('./check-companion-mobile.mjs');
} finally {
  server.close();
}

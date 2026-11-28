process.env.WALLET_RELEASE_OUTPUT = '.local-test/wallet-layout-release';
process.env.WALLET_INSTALLER_TEST = 'scripts/test-wallet-layout-release.py';
await import('./validate-wallet-compact-release.mjs');

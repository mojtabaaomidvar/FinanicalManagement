process.env.WALLET_RELEASE_OUTPUT = '.local-test/wallet-layout-release';
process.env.WALLET_INSTALLER_TEST = 'scripts/test-wallet-layout-release.py';
process.env.WALLET_VERIFY_QUICK_ADD = '1';
process.env.WALLET_BUILD_MANAGEMENT = '1';
await import('./validate-wallet-compact-release.mjs');

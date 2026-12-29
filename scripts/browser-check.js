#!/usr/bin/env node
// Run the toolbar flow first so the extension dashboard has real scans to inspect.
const assert = require('node:assert/strict');
const checkExtension = require('./extension-check');

checkExtension(async ({evaluate}, waitFor) => {
  await evaluate(`document.querySelector(".lab").open = true;
    $("orderInput").value = "ORD-DEMO-" + Date.now();
    $("orderInput").dispatchEvent(new Event("input"));
    $("proveBtn").click()`);
  await waitFor(() => evaluate('$("proofStatusVal").textContent.includes("VALID")'), 'dashboard proof');
  await evaluate('$("demoWalletBtn").click()');
  await waitFor(() => evaluate('$("walletStatus").textContent.includes("Hardhat")'), 'demo wallet');
  await evaluate('$("verifyBtn").click()');
  await waitFor(() => evaluate('$("badgeStatusVal").textContent.includes("VERIFIED")'), 'badge mint');
  assert.match(await evaluate('$("txHashVal").textContent'), /^0x/);
  console.log('✓ Extension proof lab verified a fresh order and minted a badge');
  for (const [button, rejection] of [['replayBtn', 'Nullifier already used'], ['tamperBtn', 'Invalid ZK Proof']]) {
    await evaluate(`$("${button}").click()`);
    await waitFor(() => evaluate(`$("verifyStatus").textContent.includes("${rejection}")`), rejection);
    console.log(`✓ Contract rejected: ${rejection}`);
  }
});

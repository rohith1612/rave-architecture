#!/usr/bin/env node
// Deploys RAVESBT (which inherits Groth16Verifier) to Hardhat local node
// and writes the ABI + deployed address to extension/vendor/contract.json.
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploying with:", deployer.address);

  const Factory = await hre.ethers.getContractFactory("RAVESBT");
  const contract = await Factory.deploy();
  await contract.waitForDeployment();
  const address = await contract.getAddress();
  const receipt = await contract.deploymentTransaction().wait();

  const artifact = await hre.artifacts.readArtifact("RAVESBT");
  const out = {
    address,
    abi: artifact.abi,
    chainId: 31337,
    rpcUrl: "http://127.0.0.1:8545",
    deployedAtBlock: receipt.blockNumber,
    deployer: deployer.address,
  };
  const dest = path.resolve(__dirname, "../extension/vendor/contract.json");
  fs.writeFileSync(dest, JSON.stringify(out, null, 2));
  console.log(`RAVESBT deployed at ${address} (block ${receipt.blockNumber})`);
  console.log(`ABI + address saved to ${dest}`);
}

main().catch(err => { console.error(err); process.exit(1); });

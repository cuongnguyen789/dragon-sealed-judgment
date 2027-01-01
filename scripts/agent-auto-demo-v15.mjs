// Full agent cycle, BSC testnet 97 only. Fresh bank instance from the
// 30/12 package source because the live bank oracle key is not in project.
import fs from "fs";
import { ethers } from "ethers";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { provider, loadWallets, makeSdk } from "./lib.mjs";
import bankArt from "/tmp/sealed-fix45/artifacts/contracts/DragonSealedBankV12.sol/DragonSealedBankV12.json" with {type:"json"};
import modArt from "/tmp/sealed-fix45/artifacts/contracts/DragonSealedPqcAgentV14.sol/DragonSealedPqcAgentV14.json" with {type:"json"};
import storeArt from "/tmp/sealed-fix45/artifacts/contracts/DragonSealedPqcAgentV14.sol/PqcPublicKeyStore.json" with {type:"json"};

const TOKEN="0xbD875FBC6048461f703691793049Da082CeF9e78";
const UNDER="0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC";
const STATE=new URL("../agent-kit/evidence/full-cycle-v15-auto-demo.json",import.meta.url);
const WFILE=new URL("../agent-kit/.stranger-wallet-v15.json",import.meta.url);
const state=fs.existsSync(STATE)?JSON.parse(fs.readFileSync(STATE)):{chainId:97,steps:[]};
const save=()=>fs.writeFileSync(STATE,JSON.stringify(state,null,2));
const net=await provider.getNetwork(); if(Number(net.chainId)!==97) throw new Error("wrong chain");
const funded=await loadWallets(0.001);
const owner=funded[0].wallet, oracle=funded[1].wallet;
state.owner=owner.address; state.oracle=oracle.address; save();
console.log("owner",owner.address,funded[0].balance,"oracle",oracle.address,funded[1].balance);
let agent,kp;
if(fs.existsSync(WFILE)){const j=JSON.parse(fs.readFileSync(WFILE));agent=new ethers.Wallet(j.privateKey,provider);kp={publicKey:Uint8Array.from(Buffer.from(j.pqcPublicKey,"hex")),secretKey:Uint8Array.from(Buffer.from(j.pqcSecretKey,"hex"))};}
else{agent=ethers.Wallet.createRandom().connect(provider);kp=ml_dsa65.keygen();fs.writeFileSync(WFILE,JSON.stringify({warning:"Fresh BSC testnet wallet only. Never fund with real BNB. Never share.",address:agent.address,privateKey:agent.privateKey,pqcScheme:"ML-DSA-65",pqcPublicKey:Buffer.from(kp.publicKey).toString("hex"),pqcSecretKey:Buffer.from(kp.secretKey).toString("hex"),pqcPublicKeyHash:ethers.keccak256(kp.publicKey)},null,2),{mode:0o600});}
state.agent=agent.address; state.pqcPublicKeyHash=ethers.keccak256(kp.publicKey); save();
console.log("agent",agent.address,"tBNB",ethers.formatEther(await provider.getBalance(agent.address)));
async function step(label,fn){const f=state.steps.find(s=>s.label===label);if(f){console.log("skip",label,f.tx);return f;}const tx=await fn();const r=await tx.wait();if(r.status!==1)throw new Error(label+" failed "+tx.hash);const rec={label,tx:tx.hash,gas:r.gasUsed.toString(),block:r.blockNumber,from:tx.from};state.steps.push(rec);save();console.log(label,tx.hash,"gas",rec.gas);return rec;}
if((await provider.getBalance(agent.address))<ethers.parseEther("0.002")) await step("fund-agent-tbnb",()=>owner.sendTransaction({to:agent.address,value:ethers.parseEther("0.004")}));
if(!state.bank){const f=new ethers.ContractFactory(bankArt.abi,bankArt.bytecode,owner);const c=await f.deploy(TOKEN,oracle.address);const tx=c.deploymentTransaction();const r=await tx.wait();await c.waitForDeployment();state.bank=await c.getAddress();state.steps.push({label:"deploy-bank",tx:tx.hash,gas:r.gasUsed.toString(),block:r.blockNumber,from:owner.address});save();console.log("bank",state.bank,tx.hash);}
const bank=new ethers.Contract(state.bank,bankArt.abi,provider);
const underAbi=JSON.parse(fs.readFileSync(new URL("../agent-kit/abi/USDCMock.json",import.meta.url)));
const wrapAbi=JSON.parse(fs.readFileSync(new URL("../agent-kit/abi/cUSDCMock.json",import.meta.url)));
const under=new ethers.Contract(UNDER,underAbi,provider), wrapped=new ethers.Contract(TOKEN,wrapAbi,provider);
const amt=100000000n, now=()=>Math.floor(Date.now()/1000);
await step("owner-mint",()=>under.connect(owner).mint(owner.address,amt));
await step("owner-approve-wrap",()=>under.connect(owner).approve(TOKEN,amt));
await step("owner-wrap",()=>wrapped.connect(owner).wrap(owner.address,amt));
await step("owner-set-operator",()=>wrapped.connect(owner).setOperator(state.bank,now()+30*86400));
const e64=v=>({value:BigInt(v),type:"euint64"});
let e=await makeSdk(owner).encrypt({values:[e64(500000)],contractAddress:state.bank,userAddress:owner.address});
await step("owner-deposit-vault",()=>bank.connect(owner).depositVault(e.encryptedValues[0],e.inputProof));
if(!state.keyStore){const f=new ethers.ContractFactory(storeArt.abi,storeArt.bytecode,agent);const c=await f.deploy(kp.publicKey);const tx=c.deploymentTransaction();const r=await tx.wait();await c.waitForDeployment();state.keyStore=await c.getAddress();state.steps.push({label:"deploy-key-store",tx:tx.hash,gas:r.gasUsed.toString(),block:r.blockNumber,from:agent.address});save();console.log("keyStore",state.keyStore,tx.hash);}
if(!state.module){const f=new ethers.ContractFactory(modArt.abi,modArt.bytecode,agent);const c=await f.deploy(state.bank,owner.address,state.keyStore,ethers.keccak256(kp.publicKey));const tx=c.deploymentTransaction();const r=await tx.wait();await c.waitForDeployment();state.module=await c.getAddress();state.steps.push({label:"deploy-pqc-module-v14",tx:tx.hash,gas:r.gasUsed.toString(),block:r.blockNumber,from:agent.address});save();console.log("module",state.module,tx.hash);}
const mod=new ethers.Contract(state.module,modArt.abi,provider);
e=await makeSdk(owner).encrypt({values:[e64(50000),e64(1),e64(300),e64(now()+7*86400),e64(1000),e64(77)],contractAddress:state.bank,userAddress:owner.address});
await step("owner-set-mandate",()=>bank.connect(owner).setMandate(state.module,...e.encryptedValues,e.inputProof));
e=await makeSdk(oracle).encrypt({values:[{value:8000n,type:"euint32"}],contractAddress:state.bank,userAddress:oracle.address});
await step("oracle-set-credit",()=>bank.connect(oracle).setCreditScore(state.module,e.encryptedValues[0],e.inputProof));
async function action(label,amount){
  if(state.steps.find(s=>s.label===label)){console.log("skip",label);return;}
  const enc=await makeSdk(agent).encrypt({values:[e64(amount),e64(1)],contractAddress:state.bank,userAddress:state.module});
  const deadline=now()+3600;
  const digest=await mod.actionDigest(0,enc.encryptedValues[0],enc.encryptedValues[1],enc.inputProof,deadline);
  const sig=ml_dsa65.sign(kp.secretKey,ethers.getBytes(digest));
  console.log(label,"verifyPqc",await mod.verifyPqc(digest,sig));
  await step(label,()=>mod.connect(agent).executeActionPqc(0,enc.encryptedValues[0],enc.encryptedValues[1],enc.inputProof,deadline,sig));
  const decision=await bank.lastDecision(state.module), transferred=await bank.lastTransferred(state.module);
  state[label]={amount,decisionHandle:decision,transferredHandle:transferred,nonceAfter:(await mod.nonce()).toString()};
  try{const res=await makeSdk(agent).decryption.decryptPublicValues([decision]);state[label].decisionPublic=JSON.stringify(res,(k,v)=>typeof v==="bigint"?v.toString():v);console.log(label,"decisionPublic",state[label].decisionPublic);}catch(err){state[label].decisionDecryptError=String(err.message||err).slice(0,200);console.log(label,"decision decrypt pending",state[label].decisionDecryptError);}
  save();
}
await action("pqc-draw-within-limit",1000);
await action("pqc-draw-over-limit-blocked",60000);
state.agentTbnbAfter=ethers.formatEther(await provider.getBalance(agent.address));
save(); console.log(JSON.stringify(state,null,2));

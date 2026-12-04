// Chuyển POL testnet từ ví deploy (BLOCKCHAIN_PRIVATE_KEY trong packages/contracts/.env) sang ví Operator.
// Chạy từ thư mục packages/contracts:  node scripts/fund-operator.js
// Script không in private key ra màn hình.
const fs = require("fs");
const { Wallet, JsonRpcProvider, parseEther, formatEther } = require("ethers");

const TO = "0x8d97AA1F94fC0445583d8d52Ce3e23D8C8f27b70"; // ví Operator
const AMOUNT = "0.4"; // số POL gửi

const env = fs.readFileSync(".env", "utf8");
const keyMatch = env.match(/^BLOCKCHAIN_PRIVATE_KEY=(.*)$/m);
if (!keyMatch) throw new Error("Không tìm thấy BLOCKCHAIN_PRIVATE_KEY trong .env");
const rawKey = keyMatch[1].trim().replace(/^["']|["']$/g, "");
const rpcMatch = env.match(/^POLYGON_AMOY_RPC_URL=(.*)$/m);
const rpc = rpcMatch ? rpcMatch[1].trim().replace(/^["']|["']$/g, "") : "https://rpc-amoy.polygon.technology";

(async () => {
  const provider = new JsonRpcProvider(rpc);
  const wallet = new Wallet(rawKey.startsWith("0x") ? rawKey : "0x" + rawKey, provider);
  const balance = await provider.getBalance(wallet.address);
  console.log("Ví gửi :", wallet.address, "| số dư:", formatEther(balance), "POL");
  console.log("Ví nhận:", TO, "| số dư:", formatEther(await provider.getBalance(TO)), "POL");
  if (balance < parseEther(AMOUNT) + parseEther("0.01")) throw new Error("Ví gửi không đủ số dư.");
  const tx = await wallet.sendTransaction({ to: TO, value: parseEther(AMOUNT) });
  console.log("Đã gửi", AMOUNT, "POL, hash:", tx.hash);
  await tx.wait();
  console.log("Đã xác nhận. Số dư ví nhận mới:", formatEther(await provider.getBalance(TO)), "POL");
})().catch((error) => { console.error("Lỗi:", error.message); process.exit(1); });

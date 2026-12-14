/**
 * One whole round on a chain of its own: raise, shake, give, thank.
 * Four parts, one per person. All that goes from one to the next is a link.
 */
import { createWalletClient, erc20Abi, formatUnits, http, parseEventLogs, parseUnits, type PrivateKeyAccount } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { foundry } from "viem/chains";

import {
  CORE_ABI,
  answerData,
  approveCall,
  carryFor,
  chainNow,
  checkGiveOnChain,
  describeHand,
  domain,
  encodeGive,
  encodeLive,
  expiryAfter,
  getHandFor,
  handLogsAt,
  keyOfSeed,
  newSeed,
  openAddress,
  packAttachments,
  raiseCall,
  readDescription,
  readHand,
  readLimits,
  receiptOf,
  shake,
  signGive,
  signGiveWithKey,
  simulate,
  thankCall,
  toAddress,
  walletKind,
  worstThankGas,
  type Call,
  type Give,
} from "@ahand/sdk";
import { ANVIL_KEYS, startChain } from "@ahand/sdk/testing";

// The chain: a local one with Core and a test dollar on it. In an application these are yours:
// a viem client, the Cores you trust and the token of the reward.
const chain = await startChain();
const { client, core } = chain;
const token = chain.tokens[0]!;
const getHand = getHandFor({ [chain.chainId]: client }, [{ chainId: chain.chainId, core }]);
const site = "https://ahand.example";

const raiser = privateKeyToAccount(ANVIL_KEYS[1]!);
const shaker = privateKeyToAccount(generatePrivateKey());
const giver = privateKeyToAccount(generatePrivateKey());

/** The SDK builds calls and never sends one: sending is the application's. */
async function send(account: PrivateKeyAccount, call: Call) {
  const wallet = createWalletClient({ account, chain: foundry, transport: http(chain.rpc) });
  const receipt = await client.waitForTransactionReceipt({ hash: await wallet.sendTransaction(call) });
  if (receipt.status !== "success") throw new Error(`transaction ${receipt.transactionHash} reverted`);
  return receipt;
}

const balanceOf = (address: `0x${string}`) =>
  client.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [address] });
const money = (amount: bigint) => `${formatUnits(amount, token.decimals)} ${token.symbol}`;

try {
  // ---------------------------------------------------------------- raise: the raiser
  // The seed is the link's secret. Whoever has the link can pass it on or answer; nobody else can.
  const seed = newSeed();
  const words = describeHand({ mode: "unlisted", title: "Who can fix a 1962 accordion?", content: "Two keys stick. I can ship it." });
  const { maxExpiryPeriod } = await readLimits(client, core);
  const now = await chainNow(client); // the chain's clock, never Date.now()
  const reward = parseUnits("40", token.decimals);

  await send(raiser, approveCall(token.address, core, reward));
  const raised = await send(
    raiser,
    raiseCall(core, {
      token: token.address,
      reward,
      expiry: expiryAfter(now.timestamp, 30 * 24 * 60 * 60, maxExpiryPeriod),
      rootKey: privateKeyToAddress(keyOfSeed(seed)),
      payoutGasK: 250, // each payout may use 250 thousand gas
      minClaimBps: 7000, // the giver is left with at least 70 %
      dataHash: words.dataHash,
    }),
  );
  const { handId } = parseEventLogs({ abi: CORE_ABI, eventName: "Raised", logs: raised.logs })[0]!.args;

  const { hand } = await readHand(client, core, handId);
  const shown = words.publicPart && packAttachments(words.publicPart); // a hidden Hand has no public part
  const raisedLink = await encodeLive(
    { domain: domain(chain.chainId, core), hand, signedShakes: [], seed, attachments: words.linkPart },
    { publicPart: shown },
  );
  const raisedAddress = toAddress({ site, link: raisedLink, shape: words.shape, publicPart: words.publicPart });
  console.log(`raised   hand ${handId} for ${money(reward)}`);

  // ---------------------------------------------------------------- shake: someone who knows someone
  // No wallet and no gas: the link's own key signs. The margin is what this Shake does not pass
  // on: 1 000 basis points, 10 % of the reward.
  const received = await openAddress(raisedAddress, getHand); // throws unless the link is this Hand's
  const carry = carryFor(received, received.seen.shape);
  const publicPart = carry.publicPart && packAttachments(carry.publicPart);
  const passed = await shake(
    received,
    { payee: shaker.address, nextClaimBps: received.end.claimBps - 1000 },
    { publicPart },
    carry.linkPart,
  );
  const shakenAddress = toAddress({ site, link: passed.link, shape: received.seen.shape, publicPart: carry.publicPart });
  console.log(`shaken   "${readDescription(received).title}" goes on with ${(received.end.claimBps - 1000) / 100} % left`);

  // ---------------------------------------------------------------- give: the one who can help
  // Two signatures and no transaction: the link's last key, and the giver's own account.
  const held = await openAddress(shakenAddress, getHand);
  const answer = answerData("Bring it on Friday, I have the reeds."); // keep answer.salt, send answer.words
  const give: Give = {
    signer: giver.address, // who answers
    payee: giver.address, // where the money goes: any other address will do
    claimBps: held.end.claimBps,
    routeHash: held.end.routeHash,
    dataHash: answer.dataHash,
  };
  const signedGive = {
    give,
    keySig: await signGiveWithKey(held.linkKey!, held.domain, held.hand, give),
    giverSig: await signGive(giver, await walletKind(client, giver.address), held.domain, held.hand, give),
  };
  // No secret inside: it goes back to the raiser, with the words beside it.
  const givenLink = await encodeGive({ domain: held.domain, hand: held.hand, signedShakes: held.signedShakes, signedGive });
  const givenAddress = toAddress({ site, link: givenLink, shape: "bare" });
  console.log(`given    "${answer.words}"`);

  // ---------------------------------------------------------------- thank: the raiser again
  const came = await openAddress(givenAddress, getHand);
  if (!came.signedGive) throw new Error("this link carries no Give");
  await checkGiveOnChain(client, core, handId, came.signedShakes, came.signedGive); // Core's own answer

  // Sent with its worst gas, not the wallet's estimate, so that every payout gets its full limit.
  const { gasLimit, fits } = worstThankGas(came.hand, came.signedShakes, came.signedGive);
  if (!fits) throw new Error("this route is too long for one transaction");
  const thank: Call = { ...thankCall(core, handId, came.signedShakes, came.signedGive), gas: BigInt(gasLimit) };
  const asked = await simulate(client, thank, raiser.address);
  if (!asked.ok) throw new Error(`Core would refuse: ${asked.refusal.name}`);
  await send(raiser, thank);

  const closed = await readHand(client, core, handId);
  const receipt = receiptOf(await handLogsAt(client, core, handId, closed.coreHand.closedAt));
  console.log(`thanked  ${receipt.rows.map((row) => row.eventName).join(", ")}`);
  console.log(`shaker   +${money(await balanceOf(shaker.address))}`);
  console.log(`giver    +${money(await balanceOf(giver.address))}`);
} finally {
  await chain.stop();
}

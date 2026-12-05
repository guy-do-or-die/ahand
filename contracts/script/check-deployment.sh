#!/usr/bin/env bash
# Checks a deployment JSON against its chain and this tree. Exits non-zero on the first mismatch.
#
#   bash script/check-deployment.sh <deployment.json> <rpc-url>
#
# Needs bash, Foundry's cast and jq.
#
# 1. Every field of the deployment JSON (deployments/README.md) is present, and the file is not a
#    placeholder (`core` the zero address: a chain prepared for, where nothing is deployed yet).
# 2. The chain answers with the file's chain id.
# 3. `factory` is the deterministic deployer, `salt` is keccak256("aHand.core/1"),
#    `core` = create2(factory, salt, initcodeHash), and code is there. Code at that address can only
#    have come from that initcode: this is what lets anyone trust the address without trusting us.
#    Off the local chain `initcodeHash`, and so `core`, must also be the Core pinned for that chain
#    (PINNED_INITCODE below): Base Sepolia keeps the earlier Core, the Core deployed there from commit
#    7d04a735 before the audit's fixes; Ethereum Sepolia pins the Core this tree builds; any other
#    chain takes the Core this tree builds (step 6).
# 4. Core's EIP-712 domain is "aHand" / "core"; the code's hash equals `runtimeHash`.
# 5. `deployBlock` is at or before Core's creation: no code at deployBlock - 1 (needs an RPC that
#    serves old state; skipped when it does not). An earlier block is safe: log scans start there.
# 6. `initcodeHash` equals the AHandCore this tree builds (contracts/out, compiled from
#    src/AHandCore.sol as it is now), and the recorded build settings equal foundry.toml and the
#    OpenZeppelin package. Without that build the check stops: it never says "holds" for a record it
#    has not compared with this tree. A chain pinned to an earlier Core (Base Sepolia, the earlier Core) is
#    held against its pin instead: that Core is rebuilt from the record's commit, not from this tree.
# 7. Off the local chain, a warning when `commit` is null or `dirty` is true: the record then does
#    not name a clean commit to rebuild Core from (the initcodeHash check above still holds).
# 8. On 31337: the test tokens, forwarder and account factory have code; the tokens' symbols and
#    decimals read back as written.
# 9. When `tip` names a contract (always on 31337, elsewhere after DEPLOY_TIP=true): code is there,
#    it reads this Core, and it sits at create2(factory, keccak256("aHand/AHandTip"), the AHandTip
#    this tree builds followed by the Core's address), so it is this build of Tip over this Core.
set -euo pipefail

command -v jq >/dev/null || {
  echo "check-deployment: needs jq to read the deployment JSON; install it (apt install jq, brew install jq, or https://jqlang.org) and run again" >&2
  exit 1
}

FOUNDRY_BIN=${FOUNDRY_BIN:-$HOME/.foundry/bin}
cast=$FOUNDRY_BIN/cast
contracts=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

if [[ $# -ne 2 ]]; then
  echo "usage: bash script/check-deployment.sh <deployment.json> <rpc-url>" >&2
  exit 2
fi
file=$1
rpc=$2

fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }
warn() { echo "WARN $*" >&2; }

# The deterministic deployer (the same address on every chain that has it), and aHand's Core pinned
# per chain by its initcode hash, from which the deployer derives its address. The same pins are in
# test/Deploy.t.sol and packages/abi/plugins/deployments.ts.
FACTORY=0x4e59b44847b379578588920ca78fbf26c0b4956c
R108_INITCODE=0x9035af0b8f6d937b14a2ac5e4eb29ace1f3535ec773a7d3319ab8aeeaa0f97c8   # core 0x62B211dF…8251, commit 7d04a735
SEPOLIA_INITCODE=0xd852468126075fe5695147c3e8ba9098a5fafe4208cb884b05a68ac91415cbf4 # core 0xA04fBac5…eb9A7, this tree
pinned_initcode() {
  case $1 in
    84532) echo "$R108_INITCODE" ;;
    11155111) echo "$SEPOLIA_INITCODE" ;;
    *) echo "" ;; # the Core this tree builds, step 6
  esac
}
lower() { tr '[:upper:]' '[:lower:]'; }
field() { jq -r "$1" "$file"; }

[[ -f $file ]] || fail "no file $file"
for key in chainId core factory salt initcodeHash runtimeHash deployBlock tokens forwarder accountFactory \
  commit dirty solc optimizerRuns evmVersion oz; do
  jq -e "has(\"$key\")" "$file" >/dev/null || fail "field $key is missing"
done
ok "every field is present"
[[ $(field .core | lower) != 0x0000000000000000000000000000000000000000 ]] ||
  fail "$file is a placeholder: Core is not deployed on chain $(field .chainId) yet (docs/deploy.md, \"Genesis on Base\")"

chain_id=$(field .chainId)
[[ $("$cast" chain-id --rpc-url "$rpc") == "$chain_id" ]] || fail "the RPC is not chain $chain_id"
ok "chain $chain_id"

core=$(field .core)
[[ $(field .factory | lower) == "$FACTORY" ]] || fail "factory $(field .factory) is not the deterministic deployer $FACTORY"
ok "factory is the deterministic deployer"
derived=$("$cast" compute-address "$(field .factory)" --salt "$(field .salt)" --init-code-hash "$(field .initcodeHash)" | awk '{print $NF}')
[[ $(echo "$derived" | lower) == $(echo "$core" | lower) ]] || fail "core $core is not create2(factory, salt, initcodeHash) = $derived"
ok "core $core = create2(factory, salt, initcodeHash)"
[[ $(field .salt | lower) == $("$cast" keccak "aHand.core/1") ]] || fail "salt is not keccak256(\"aHand.core/1\")"
ok "salt = keccak256(\"aHand.core/1\")"
pinned=$(pinned_initcode "$chain_id")
if [[ -n $pinned ]]; then
  [[ $(field .initcodeHash | lower) == "$pinned" ]] ||
    fail "initcodeHash $(field .initcodeHash) is not the Core pinned for chain $chain_id ($pinned): its core would be another address"
  ok "core is the Core pinned for chain $chain_id"
fi

code=$("$cast" code "$core" --rpc-url "$rpc")
[[ $code != "0x" ]] || fail "no code at $core"
[[ $("$cast" keccak "$code") == $(field .runtimeHash | lower) ]] || fail "the code's hash is not runtimeHash"
ok "code is there and its hash is runtimeHash"

domain=$("$cast" call "$core" "eip712Domain()(bytes1,string,string,uint256,address,bytes32,uint256[])" --rpc-url "$rpc")
[[ $(sed -n 2p <<<"$domain") == '"aHand"' && $(sed -n 3p <<<"$domain") == '"core"' ]] || fail "EIP-712 domain is not aHand/core"
ok "EIP-712 domain aHand / core"

deploy_block=$(field .deployBlock)
# Checked before any arithmetic: bash evaluates a name inside (( )) as an expression, so a crafted
# value in someone else's record could run a command.
[[ $deploy_block =~ ^[0-9]+$ ]] || fail "deployBlock is not a whole number"
if ((deploy_block > 0)); then
  if before=$("$cast" code "$core" --block $((deploy_block - 1)) --rpc-url "$rpc" 2>/dev/null); then
    [[ $before == "0x" ]] || fail "deployBlock $deploy_block is after Core's creation: code is there at block $((deploy_block - 1))"
    ok "deployBlock $deploy_block is at or before Core's creation"
  else
    echo "skip deployBlock against the chain: the RPC does not serve block $((deploy_block - 1))"
  fi
fi

artifact=$contracts/out/AHandCore.sol/AHandCore.json
[[ -f $artifact ]] ||
  fail "contracts/out holds no AHandCore build, so initcodeHash is not compared with this tree: run forge build in contracts/ and check again"
# The build must be of src/AHandCore.sol as it is now: an out/ left from an earlier source would
# compare the record with another Core. The metadata records the keccak256 of every source.
compiled=$(jq -r '(.metadata // (.rawMetadata | fromjson)).sources | to_entries[]
  | select(.key | endswith("src/AHandCore.sol")) | .value.keccak256' "$artifact")
[[ $compiled == $("$cast" keccak <"$contracts/src/AHandCore.sol") ]] ||
  fail "contracts/out was built from another src/AHandCore.sol than the one in this tree: run forge build in contracts/ and check again"
built=$("$cast" keccak "$(jq -r .bytecode.object "$artifact")")
if [[ -n $pinned && $pinned != "$built" ]]; then
  ok "initcodeHash is the Core pinned for chain $chain_id, an earlier build: this tree builds $built; rebuild commit $(field .commit) to compare"
else
  [[ $built == $(field .initcodeHash | lower) ]] || fail "initcodeHash differs from the AHandCore this tree builds ($built)"
  ok "initcodeHash = the AHandCore built in contracts/out from src/AHandCore.sol as it is"
fi

toml=$contracts/foundry.toml
[[ $(grep -E '^solc *=' "$toml" | sed -E 's/.*"(.*)".*/\1/') == $(field .solc) ]] || fail "solc differs from foundry.toml"
[[ $(grep -E '^optimizer_runs *=' "$toml" | sed -E 's/[^0-9]//g') == $(field .optimizerRuns) ]] || fail "optimizerRuns differs from foundry.toml"
[[ $(grep -E '^evm_version *=' "$toml" | sed -E 's/^[^"]*"([^"]*)".*/\1/') == $(field .evmVersion) ]] || fail "evmVersion differs from foundry.toml"
oz=$(jq -r .version "$contracts/lib/openzeppelin-contracts/package.json" 2>/dev/null || echo "?")
[[ $oz == $(field .oz) ]] || fail "oz $(field .oz) differs from lib/openzeppelin-contracts ($oz)"
ok "solc $(field .solc), optimizer $(field .optimizerRuns), evm $(field .evmVersion), OpenZeppelin $(field .oz)"

if [[ $chain_id != 31337 ]]; then
  [[ $(field .commit) != null ]] || warn "commit is null: the record names no commit to rebuild Core from"
  [[ $(field .dirty) != true ]] || warn "dirty is true: Core was built from uncommitted changes to src/ or foundry.toml"
fi

if [[ $chain_id == 31337 ]]; then
  for key in forwarder accountFactory; do
    addr=$(field ".$key")
    [[ $addr != null && $("$cast" code "$addr" --rpc-url "$rpc") != "0x" ]] || fail "$key has no code"
  done
  count=$(jq '.tokens | length' "$file")
  [[ $count -ge 2 ]] || fail "expected the two test tokens"
  for ((i = 0; i < count; i++)); do
    addr=$(field ".tokens[$i].address")
    [[ $("$cast" call "$addr" "symbol()(string)" --rpc-url "$rpc") == "\"$(field ".tokens[$i].symbol")\"" ]] || fail "token $addr: symbol"
    [[ $("$cast" call "$addr" "decimals()(uint8)" --rpc-url "$rpc") == "$(field ".tokens[$i].decimals")" ]] || fail "token $addr: decimals"
  done
  ok "forwarder, account factory and $count tokens have code and read back"
else
  [[ $(field .forwarder) == null && $(field .accountFactory) == null ]] || fail "forwarder and accountFactory must be null off 31337"
fi

tip=$(field '.tip // null')
if [[ $tip != null ]]; then
  [[ $("$cast" code "$tip" --rpc-url "$rpc") != "0x" ]] || fail "tip has no code"
  [[ $("$cast" call "$tip" "core()(address)" --rpc-url "$rpc" | lower) == $(field .core | lower) ]] || fail "tip reads another Core"
  tip_artifact=$contracts/out/AHandTip.sol/AHandTip.json
  [[ -f $tip_artifact ]] || fail "contracts/out holds no AHandTip build, so tip is not compared with this tree: run forge build in contracts/"
  tip_initcode=$("$cast" keccak "$(jq -r .bytecode.object "$tip_artifact")$("$cast" abi-encode "constructor(address)" "$core" | sed 's/^0x//')")
  derived=$("$cast" compute-address "$(field .factory)" --salt "$("$cast" keccak "aHand/AHandTip")" --init-code-hash "$tip_initcode" | awk '{print $NF}')
  [[ $(echo "$derived" | lower) == $(echo "$tip" | lower) ]] ||
    fail "tip $tip is not create2(factory, keccak256(\"aHand/AHandTip\"), the AHandTip this tree builds over $core) = $derived"
  ok "tip $tip is this tree's AHandTip over this Core, at its create2 address, and reads this Core"
fi

echo "deployment $file holds on chain $chain_id"

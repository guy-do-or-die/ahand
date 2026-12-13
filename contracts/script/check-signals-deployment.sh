#!/usr/bin/env bash
# Checks a deployment JSON of AHandSignals against its chain and this tree. Exits non-zero on the
# first mismatch.
#
#   bash script/check-signals-deployment.sh <deployment.json> <rpc-url>
#
# Needs bash, Foundry's cast and jq.
#
# 1. Every field of the deployment JSON (deployments/README.md) is present.
# 2. The chain answers with the file's chain id.
# 3. `factory` is the deterministic deployer; the two salts are keccak256("aHand.signals.meta/1")
#    and keccak256("aHand.signals/1"); `meta` = create2(factory, metaSalt, metaInitcodeHash) and
#    `signals` = create2(factory, signalsSalt, signalsInitcodeHash); code is at both, and its hash
#    is the recorded runtime hash.
# 4. Signals reads the recorded Core, and that Core is the one this tree records for the chain
#    (deployments/<chainId>.json), when there is such a file. On Base, Base Sepolia, Ethereum and
#    Ethereum Sepolia the recorded measure is Circle's USDC, and the recorded SwapRouter02 and
#    PoolManager are the chain's Uniswap ones. Signals swaps through the recorded two.
# 5. Signals says it has the ERC-165, ERC-1155 and ERC-1155 metadata interfaces, that no Signal can
#    be moved, and names its collection.
# 6. `owner`, `meta` and `measure` are what the constructor was given. The owner can hand Signals
#    over and name another metadata contract or measure later, so a difference today is a
#    warning, not a failure.
# 7. `deployBlock` is at or before the creation of Signals (skipped when the RPC serves no old
#    state).
# 8. The two initcode hashes equal what this tree builds (contracts/out, compiled from src/ as it is
#    now), Signals' with the six constructor arguments, and the recorded build settings equal
#    foundry.toml and the OpenZeppelin package. Without that build the check stops: it never says
#    "holds" for a record it has not compared with this tree.
# 9. Off the local chain, a warning when `commit` is null or `dirty` is true.
set -euo pipefail

command -v jq >/dev/null || {
  echo "check-signals-deployment: needs jq to read the deployment JSON; install it (apt install jq, brew install jq, or https://jqlang.org) and run again" >&2
  exit 1
}

FOUNDRY_BIN=${FOUNDRY_BIN:-$HOME/.foundry/bin}
cast=$FOUNDRY_BIN/cast
contracts=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

if [[ $# -ne 2 ]]; then
  echo "usage: bash script/check-signals-deployment.sh <deployment.json> <rpc-url>" >&2
  exit 2
fi
file=$1
rpc=$2

fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok   $*"; }
warn() { echo "WARN $*" >&2; }

FACTORY=0x4e59b44847b379578588920ca78fbf26c0b4956c
lower() { tr '[:upper:]' '[:lower:]'; }
field() { jq -r "$1" "$file"; }
same() { [[ $(echo "$1" | lower) == $(echo "$2" | lower) ]]; }

[[ -f $file ]] || fail "no file $file"
for key in chainId core owner measure swapRouter poolManager factory meta metaSalt metaInitcodeHash metaRuntimeHash signals signalsSalt \
  signalsInitcodeHash signalsRuntimeHash deployBlock commit dirty solc optimizerRuns evmVersion oz v4Core; do
  jq -e "has(\"$key\")" "$file" >/dev/null || fail "field $key is missing"
done
ok "every field is present"

chain_id=$(field .chainId)
[[ $chain_id =~ ^[0-9]+$ ]] || fail "chainId is not a whole number"
[[ $("$cast" chain-id --rpc-url "$rpc") == "$chain_id" ]] || fail "the RPC is not chain $chain_id"
ok "chain $chain_id"

core=$(field .core)
owner=$(field .owner)
measure=$(field .measure)
swap_router=$(field .swapRouter)
pool_manager=$(field .poolManager)
meta=$(field .meta)
signals=$(field .signals)

same "$(field .factory)" "$FACTORY" || fail "factory $(field .factory) is not the deterministic deployer $FACTORY"
ok "factory is the deterministic deployer"
[[ $(field .metaSalt | lower) == $("$cast" keccak "aHand.signals.meta/1") ]] || fail "metaSalt is not keccak256(\"aHand.signals.meta/1\")"
[[ $(field .signalsSalt | lower) == $("$cast" keccak "aHand.signals/1") ]] || fail "signalsSalt is not keccak256(\"aHand.signals/1\")"
ok "salts are keccak256(\"aHand.signals.meta/1\") and keccak256(\"aHand.signals/1\")"

derived=$("$cast" compute-address "$(field .factory)" --salt "$(field .metaSalt)" --init-code-hash "$(field .metaInitcodeHash)" | awk '{print $NF}')
same "$derived" "$meta" || fail "meta $meta is not create2(factory, metaSalt, metaInitcodeHash) = $derived"
derived=$("$cast" compute-address "$(field .factory)" --salt "$(field .signalsSalt)" --init-code-hash "$(field .signalsInitcodeHash)" | awk '{print $NF}')
same "$derived" "$signals" || fail "signals $signals is not create2(factory, signalsSalt, signalsInitcodeHash) = $derived"
ok "meta $meta and signals $signals are at their create2 addresses"

for pair in "meta:$meta:metaRuntimeHash" "signals:$signals:signalsRuntimeHash"; do
  IFS=: read -r name address key <<<"$pair"
  code=$("$cast" code "$address" --rpc-url "$rpc")
  [[ $code != "0x" ]] || fail "no code at $name $address"
  [[ $("$cast" keccak "$code") == $(field ".$key" | lower) ]] || fail "the code's hash at $name is not $key"
done
ok "code is at both and its hashes are the recorded ones"

same "$("$cast" call "$signals" "core()(address)" --rpc-url "$rpc")" "$core" || fail "Signals does not read the recorded Core $core"
core_record=$contracts/deployments/$chain_id.json
if [[ -f $core_record ]]; then
  same "$(jq -r .core "$core_record")" "$core" || fail "core $core is not the Core recorded in deployments/$chain_id.json"
  ok "Signals reads Core $core, the one recorded for chain $chain_id"
else
  ok "Signals reads Core $core"
  echo "skip Core against deployments/$chain_id.json: no such file"
fi

# Circle's USDC on the chains Signals may be deployed on, as script/DeploySignals.s.sol's circleUsdc.
# Uniswap's SwapRouter02 and PoolManager on the same chains, as its uniswap.
case $chain_id in
  8453) circle=0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913 router=0x2626664c2603336E57B271c5C0b26F421741e481 manager=0x498581fF718922c3f8e6A244956aF099B2652b2b ;;
  84532) circle=0x036CbD53842c5426634e7929541eC2318f3dCF7e router=0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4 manager=0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408 ;;
  1) circle=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48 router=0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45 manager=0x000000000004444c5dc75cB358380D2e3dE08A90 ;;
  11155111) circle=0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238 router=0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E manager=0xE03A1074c86CFeDd5C142C4F04F1a1536e203543 ;;
  *) circle= router= manager= ;;
esac
same "$("$cast" call "$signals" "swapRouter()(address)" --rpc-url "$rpc")" "$swap_router" || fail "Signals does not swap through the recorded SwapRouter02 $swap_router"
same "$("$cast" call "$signals" "poolManager()(address)" --rpc-url "$rpc")" "$pool_manager" || fail "Signals does not swap through the recorded PoolManager $pool_manager"
if [[ -n $router ]]; then
  same "$swap_router" "$router" || fail "swapRouter $swap_router is not Uniswap's SwapRouter02 on chain $chain_id, $router"
  same "$pool_manager" "$manager" || fail "poolManager $pool_manager is not Uniswap's PoolManager on chain $chain_id, $manager"
  ok "Signals swaps through Uniswap's SwapRouter02 $swap_router and PoolManager $pool_manager"
else
  ok "Signals swaps through $swap_router and $pool_manager"
fi
if [[ -n $circle ]]; then
  same "$measure" "$circle" || fail "measure $measure is not Circle's USDC on chain $chain_id, $circle"
  ok "the first measure is Circle's USDC $measure"
fi
now_measure=$("$cast" call "$signals" "measure()(address)" --rpc-url "$rpc")
same "$now_measure" "$measure" && ok "Signals measures donations in the recorded measure $measure" || warn "Signals measures donations in $now_measure now; the record names $measure, the first"

for id in 0x01ffc9a7 0xd9b67a26 0x0e89341c; do
  [[ $("$cast" call "$signals" "supportsInterface(bytes4)(bool)" "$id" --rpc-url "$rpc") == true ]] || fail "Signals does not say it has interface $id"
done
[[ $("$cast" call "$signals" "defaultLocked()(bool)" --rpc-url "$rpc") == true ]] || fail "Signals does not say that no Signal can be moved"
ok "ERC-165, ERC-1155 and its metadata interface; no Signal can be moved"
name=$("$cast" call "$signals" "name()(string)" --rpc-url "$rpc" 2>/dev/null) || name=
[[ -n $name && $name != '""' ]] && ok "the collection is named $name" || warn "Signals answers no name: its metadata contract does not answer"

now_owner=$("$cast" call "$signals" "owner()(address)" --rpc-url "$rpc")
same "$now_owner" "$owner" && ok "owner is $owner" || warn "owner is $now_owner now; the record names $owner, the first"
now_meta=$("$cast" call "$signals" "meta()(address)" --rpc-url "$rpc")
same "$now_meta" "$meta" && ok "Signals asks the recorded metadata contract" || warn "Signals asks $now_meta now; the record names $meta, the first"

deploy_block=$(field .deployBlock)
# Checked before any arithmetic: bash evaluates a name inside (( )) as an expression, so a crafted
# value in someone else's record could run a command.
[[ $deploy_block =~ ^[0-9]+$ ]] || fail "deployBlock is not a whole number"
if ((deploy_block > 0)); then
  if before=$("$cast" code "$signals" --block $((deploy_block - 1)) --rpc-url "$rpc" 2>/dev/null); then
    [[ $before == "0x" ]] || fail "deployBlock $deploy_block is after the creation of Signals: code is there at block $((deploy_block - 1))"
    ok "deployBlock $deploy_block is at or before the creation of Signals"
  else
    echo "skip deployBlock against the chain: the RPC does not serve block $((deploy_block - 1))"
  fi
fi

meta_artifact=$contracts/out/AHandSignalsMeta.sol/AHandSignalsMeta.json
signals_artifact=$contracts/out/AHandSignals.sol/AHandSignals.json
[[ -f $meta_artifact && -f $signals_artifact ]] ||
  fail "contracts/out holds no build of AHandSignals and AHandSignalsMeta, so the initcode hashes are not compared with this tree: run forge build in contracts/ and check again"
# The build must be of src/ as it is now: an out/ left from an earlier source would compare the
# record with another Signals. The metadata records the keccak256 of every source, the files of src/
# that Signals imports among them.
for artifact in "$meta_artifact" "$signals_artifact"; do
  sources=$(jq -r '(.metadata // (.rawMetadata | fromjson)).sources | to_entries[]
    | select(.key | test("(^|/)src/AHand[A-Za-z]*[.]sol$")) | "\(.value.keccak256) \(.key | sub("^.*/"; ""))"' "$artifact")
  own=$(basename "$artifact" .json).sol
  grep -q " $own\$" <<<"$sources" || fail "the build in contracts/out does not name src/$own among its sources: run forge build in contracts/ and check again"
  while read -r compiled name; do
    [[ -f $contracts/src/$name && $compiled == $("$cast" keccak <"$contracts/src/$name") ]] ||
      fail "contracts/out was built from another src/$name than the one in this tree: run forge build in contracts/ and check again"
  done <<<"$sources"
done
built=$("$cast" keccak "$(jq -r .bytecode.object "$meta_artifact")")
[[ $built == $(field .metaInitcodeHash | lower) ]] || fail "metaInitcodeHash differs from the AHandSignalsMeta this tree builds ($built)"
arguments=$("$cast" abi-encode "constructor(address,address,address,address,address,address)" "$core" "$owner" "$measure" "$swap_router" "$pool_manager" "$meta")
built=$("$cast" keccak "$(jq -r .bytecode.object "$signals_artifact")${arguments#0x}")
[[ $built == $(field .signalsInitcodeHash | lower) ]] || fail "signalsInitcodeHash differs from the AHandSignals this tree builds with these arguments ($built)"
ok "both initcode hashes = what contracts/out builds from src/ as it is, Signals' with its six arguments"

toml=$contracts/foundry.toml
[[ $(grep -E '^solc *=' "$toml" | sed -E 's/.*"(.*)".*/\1/') == $(field .solc) ]] || fail "solc differs from foundry.toml"
[[ $(grep -E '^optimizer_runs *=' "$toml" | sed -E 's/[^0-9]//g') == $(field .optimizerRuns) ]] || fail "optimizerRuns differs from foundry.toml"
[[ $(grep -E '^evm_version *=' "$toml" | sed -E 's/^[^"]*"([^"]*)".*/\1/') == $(field .evmVersion) ]] || fail "evmVersion differs from foundry.toml"
oz=$(jq -r .version "$contracts/lib/openzeppelin-contracts/package.json" 2>/dev/null || echo "?")
[[ $oz == $(field .oz) ]] || fail "oz $(field .oz) differs from lib/openzeppelin-contracts ($oz)"
v4core=$(git -C "$contracts/lib/v4-core" describe --tags --exact-match 2>/dev/null || echo "?")
[[ $v4core == $(field .v4Core) ]] || fail "v4Core $(field .v4Core) differs from lib/v4-core ($v4core)"
ok "solc $(field .solc), optimizer $(field .optimizerRuns), evm $(field .evmVersion), OpenZeppelin $(field .oz), Uniswap v4-core $(field .v4Core)"

if [[ $chain_id != 31337 ]]; then
  [[ $(field .commit) != null ]] || warn "commit is null: the record names no commit to rebuild the two contracts from"
  [[ $(field .dirty) != true ]] || warn "dirty is true: the contracts were built from uncommitted changes to src/ or foundry.toml"
fi

echo "deployment $file holds on chain $chain_id"

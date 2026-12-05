// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {console} from "forge-std/Script.sol";
import {ModEns, ModEnsLive, IModUserRegistry, IModResolver} from "./DeployModEns.s.sol";
import {HandSpawner} from "../src/HandSpawner.sol";

/// Run C, the freeze at gate B3 (spec §10.2), after the owner's "now". One password, two transactions:
///   MOD_COMPOSE=0x<hash>[,0x<hash>]
///   forge script --root periphery periphery/script/FreezeModEns.s.sol --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// Writes ahand.compose and freezes the spawner: its mod and endpoint never change again. Irreversible for the
/// spawner, so it first checks the spawner against the name: mod = addr(60), endpoint = agent-endpoint[web], its
/// registry, REGISTRAR only, its Core and label. The ahand.eth owner stays the only root of the verifier's registry and resolver.
contract FreezeModEns is ModEnsLive {
    function run() external {
        onlyOwner();
        (IModUserRegistry registry, IModResolver resolver, HandSpawner spawner) = live();
        string memory compose = vm.envString("MOD_COMPOSE");
        require(bytes(compose).length >= 66, "MOD_COMPOSE is not a hash");
        require(spawner.ADMIN() == msg.sender && !spawner.frozen(), "not the spawner's admin, or frozen already");
        require(registry.roles(0, msg.sender) == ModEns.ALL_ROLES && resolver.roles(0, msg.sender) == ModEns.ALL_ROLES, "owner lacks ALL");
        // What freeze() locks for good must already be what the name says: the mod key, the endpoint, the registry
        // the spawner registers in, the Core and label its names carry. The spawner is the one ahand.spawner names (live()).
        require(spawner.mod() == modAddr(resolver), "spawner.mod() is not addr(60) of the verifier's name");
        string memory url = spawner.endpoint();
        require(bytes(url).length > 0, "the spawner has no endpoint: run ConnectModEns first");
        require(keccak256(bytes(url)) == keccak256(bytes(modText(resolver, "agent-endpoint[web]"))), "spawner.endpoint() differs from agent-endpoint[web]");
        require(address(spawner.REGISTRY()) == address(registry), "the spawner registers in another registry");
        require(registry.roles(0, address(spawner)) == ModEns.ROLE_REGISTRAR, "the spawner does not hold exactly REGISTRAR");
        require(spawner.CORE() == ModEns.CORE && spawner.BASE_CHAIN_ID() == ModEns.BASE_CHAIN_ID, "the spawner serves another Core");
        require(keccak256(bytes(spawner.parentLabel())) == keccak256(bytes(ModEns.LABEL)), "the spawner names Hands under another label");
        console.log("locks mod", spawner.mod());
        console.log("locks endpoint", url);

        vm.startBroadcast(msg.sender);
        resolver.setText(ModEns.dns(), "ahand.compose", compose);
        spawner.freeze();
        vm.stopBroadcast();
        console.log("frozen: mod", spawner.mod());
        console.log("endpoint", spawner.endpoint());
    }
}

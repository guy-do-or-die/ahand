// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {JudgeEns, IJudgeUserRegistry, IJudgeResolver} from "./DeployJudgeEns.s.sol";
import {HandSpawner} from "../src/HandSpawner.sol";

/// The freeze at gate B3 (spec §10.2), irreversible, judge-admin only, after the owner's "now":
///   JUDGE_COMPOSE=0x<hash>[,0x<hash>] forge script script/FreezeJudgeEns.s.sol --rpc-url sepolia --private-key ... --broadcast --skip-simulation
/// Writes ahand.compose, freezes the spawner's judge and endpoint, and drops judge-admin's root roles on the verifier's
/// registry and resolver, so the role graph shows only the ahand.eth owner at the root.
contract FreezeJudgeEns is Script {
    function run() external {
        address admin = msg.sender;
        IJudgeUserRegistry registry = IJudgeUserRegistry(vm.envAddress("JUDGE_REGISTRY"));
        IJudgeResolver resolver = IJudgeResolver(vm.envAddress("JUDGE_RESOLVER"));
        HandSpawner spawner = HandSpawner(vm.envAddress("JUDGE_SPAWNER"));
        string memory compose = vm.envString("JUDGE_COMPOSE");

        // the tree must not be left without a root, and the spawner must be ready for good
        require(registry.roles(0, JudgeEns.AHAND_OWNER) == JudgeEns.ALL_ROLES, "owner lacks ALL on the registry");
        require(resolver.roles(0, JudgeEns.AHAND_OWNER) == JudgeEns.ALL_ROLES, "owner lacks ALL on the resolver");
        require(spawner.ADMIN() == admin && !spawner.frozen(), "not the spawner's admin, or frozen already");
        require(bytes(spawner.endpoint()).length > 0, "spawner has no endpoint");
        require(bytes(compose).length >= 66, "JUDGE_COMPOSE is not a hash");

        vm.startBroadcast(admin);
        resolver.setText(JudgeEns.dns(), "ahand.compose", compose);
        spawner.freeze();
        resolver.revokeRootRoles(JudgeEns.ALL_ROLES, admin);
        registry.revokeRootRoles(JudgeEns.ALL_ROLES, admin);
        vm.stopBroadcast();

        require(registry.roles(0, admin) == 0 && resolver.roles(0, admin) == 0, "judge-admin still holds a root role");
        console.log("frozen; judge-admin holds no root role on", JudgeEns.LABEL);
    }
}

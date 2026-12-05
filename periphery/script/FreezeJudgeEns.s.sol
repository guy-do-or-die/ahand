// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {console} from "forge-std/Script.sol";
import {JudgeEns, JudgeEnsLive, IJudgeUserRegistry, IJudgeResolver} from "./DeployJudgeEns.s.sol";
import {HandSpawner} from "../src/HandSpawner.sol";

/// Run C, the freeze at gate B3 (spec §10.2), after the owner's "now". One password, two transactions:
///   JUDGE_COMPOSE=0x<hash>[,0x<hash>]
///   forge script --root periphery periphery/script/FreezeJudgeEns.s.sol --rpc-url <sepolia>
///     --account default --sender <owner> --broadcast --skip-simulation --slow --optimize --optimizer-runs 200
/// Writes ahand.compose and freezes the spawner: its judge and endpoint never change again. Irreversible for the
/// spawner. The ahand.eth owner stays the only root of the verifier's registry and resolver.
contract FreezeJudgeEns is JudgeEnsLive {
    function run() external {
        onlyOwner();
        (IJudgeUserRegistry registry, IJudgeResolver resolver, HandSpawner spawner) = live();
        string memory compose = vm.envString("JUDGE_COMPOSE");
        require(bytes(compose).length >= 66, "JUDGE_COMPOSE is not a hash");
        require(spawner.ADMIN() == msg.sender && !spawner.frozen(), "not the spawner's admin, or frozen already");
        require(bytes(spawner.endpoint()).length > 0, "the spawner has no endpoint: run ConnectJudgeEns first");
        require(registry.roles(0, msg.sender) == JudgeEns.ALL_ROLES && resolver.roles(0, msg.sender) == JudgeEns.ALL_ROLES, "owner lacks ALL");

        vm.startBroadcast(msg.sender);
        resolver.setText(JudgeEns.dns(), "ahand.compose", compose);
        spawner.freeze();
        vm.stopBroadcast();
        console.log("frozen: judge", spawner.judge());
        console.log("endpoint", spawner.endpoint());
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {JudgeEns} from "./DeployJudgeEns.s.sol";

interface IIdentityRegistry {
    function register(string calldata agentURI) external returns (uint256 agentId);
    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
}

/// ERC-8004 (spec §5.6): the verifier's gas key J_id registers itself as an agent, signed with J_id's test key:
///   AGENT_URI=<url> forge script --root periphery periphery/script/RegisterJudgeAgent.s.sol --rpc-url <sepolia>
///     --private-key <J_id key> --broadcast --skip-simulation --slow
/// The agent's id is in the Registered event of the receipt; the owner's ConnectJudgeEns writes the ENSIP-25 link with it.
contract RegisterJudgeAgent is Script {
    function run() external {
        string memory uri = vm.envString("AGENT_URI");
        vm.startBroadcast(msg.sender);
        uint256 agentId = IIdentityRegistry(JudgeEns.IDENTITY_REGISTRY).register(uri);
        vm.stopBroadcast();
        console.log("agentId (from local execution; take the Registered event's)", agentId);
        console.log("key", JudgeEns.agentRegistrationKey(agentId));
    }
}

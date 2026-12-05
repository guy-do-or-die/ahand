// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {JudgeEns, IJudgeResolver} from "./DeployJudgeEns.s.sol";

interface IIdentityRegistry {
    function register(string calldata agentURI) external returns (uint256 agentId);
    event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
}

/// ERC-8004 and ENSIP-25 both ways (spec §5.6), two runs:
///   AGENT_URI=<url> forge script script/RegisterJudgeAgent.s.sol --rpc-url sepolia --private-key <JUDGE_ID key> --broadcast --skip-simulation
///   AGENT_ID=<id>   forge script script/RegisterJudgeAgent.s.sol --sig "link()" --rpc-url sepolia --private-key <judge-admin key> --broadcast --skip-simulation
/// The second must run before FreezeJudgeEns; after it only the ahand.eth owner can write the record.
contract RegisterJudgeAgent is Script {
    /// The verifier's key registers itself as an agent; the agent's id comes from the Registered event.
    function run() external {
        string memory uri = vm.envString("AGENT_URI");
        vm.startBroadcast(msg.sender);
        uint256 agentId = IIdentityRegistry(JudgeEns.IDENTITY_REGISTRY).register(uri);
        vm.stopBroadcast();
        console.log("agentId", agentId);
        console.log("key", key(agentId));
    }

    /// agent-registration[<ERC-7930 address of the registry>][<agentId>] = "1" on the verifier's name.
    function link() external {
        IJudgeResolver resolver = IJudgeResolver(vm.envAddress("JUDGE_RESOLVER"));
        uint256 agentId = vm.envUint("AGENT_ID");
        vm.startBroadcast(msg.sender);
        resolver.setText(JudgeEns.dns(), key(agentId), "1");
        vm.stopBroadcast();
        console.log("written", key(agentId));
    }

    /// ERC-7930 interoperable address: version 0001, chain type 0000 (eip155), chain ref length 03, aa36a7 (11155111),
    /// address length 14, then the registry's address in lowercase hex.
    function key(uint256 agentId) public pure returns (string memory) {
        string memory addr = JudgeEns.lower(JudgeEns.IDENTITY_REGISTRY);
        string memory interop = string.concat("0x0001000003aa36a714", _strip0x(addr));
        return string.concat("agent-registration[", interop, "][", vm.toString(agentId), "]");
    }

    function _strip0x(string memory s) private pure returns (string memory) {
        bytes memory b = bytes(s);
        bytes memory out = new bytes(b.length - 2);
        for (uint256 i = 2; i < b.length; i++) out[i - 2] = b[i];
        return string(out);
    }
}

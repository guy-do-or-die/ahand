// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console} from "forge-std/Script.sol";
import {JudgeEns, IJudgeResolver} from "./DeployJudgeEns.s.sol";

interface IAhandRegistry {
    function register(string calldata label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry)
        external
        returns (uint256 tokenId);
    function getSubregistry(string calldata label) external view returns (address);
}

/// The ahand.eth owner's two transactions (spec §4.0 steps 5 and 6), each its own run with the owner's keystore:
///   forge script script/SetAhandRecords.s.sol --sig "registerJudge()" --rpc-url sepolia --account default --broadcast --skip-simulation
///   forge script script/SetAhandRecords.s.sol --sig "ahandRecords()"  --rpc-url sepolia --account default --broadcast --skip-simulation
contract SetAhandRecords is Script {
    /// Registers <LABEL>.ahand.eth to the owner with the verifier's own registry and resolver, until JudgeEns.EXPIRY.
    /// No token roles: the owner's root ALL on the ahand.eth registry already covers the name.
    function registerJudge() external {
        address registry = vm.envAddress("JUDGE_REGISTRY");
        address resolver = vm.envAddress("JUDGE_RESOLVER");
        require(msg.sender == JudgeEns.AHAND_OWNER, "sign as the ahand.eth owner");
        require(registry.code.length > 0 && resolver.code.length > 0, "registry or resolver has no code");
        require(IAhandRegistry(JudgeEns.AHAND_REGISTRY).getSubregistry(JudgeEns.LABEL) == address(0), "label already registered");

        vm.startBroadcast(msg.sender);
        IAhandRegistry(JudgeEns.AHAND_REGISTRY).register(JudgeEns.LABEL, JudgeEns.AHAND_OWNER, registry, resolver, 0, JudgeEns.EXPIRY);
        vm.stopBroadcast();
        console.log(string.concat(JudgeEns.LABEL, ".ahand.eth registered"));
    }

    /// One multicall on the ahand.eth resolver: Core as ahand.eth's Base Sepolia address, USDC as ahand.token.
    function ahandRecords() external {
        require(msg.sender == JudgeEns.AHAND_OWNER, "sign as the ahand.eth owner");
        bytes[] memory calls = new bytes[](2);
        calls[0] = abi.encodeCall(IJudgeResolver.setAddress, (JudgeEns.AHAND_DNS, JudgeEns.BASE_COIN_TYPE, abi.encodePacked(JudgeEns.CORE)));
        calls[1] = abi.encodeCall(IJudgeResolver.setText, (JudgeEns.AHAND_DNS, "ahand.token", JudgeEns.onBase(JudgeEns.BASE_USDC)));

        vm.startBroadcast(msg.sender);
        IJudgeResolver(JudgeEns.AHAND_RESOLVER).multicall(calls);
        vm.stopBroadcast();
        console.log("ahand.eth: Core on Base Sepolia and ahand.token written");
    }
}

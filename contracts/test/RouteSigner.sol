// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Test} from "forge-std/Test.sol";
import {AHandCore, Shake, Give, SignedShake, SignedGive} from "../src/AHandCore.sol";
import {shakeStructHash, giveStructHash, digestOf} from "./Helpers.sol";

/// Keys and signing for tests that build routes by hand: a root key, two keys a route passes
/// through, and a giver.
abstract contract RouteSigner is Test {
    AHandCore core;
    uint256 constant ROOT_PK = 0xA11CE5;
    uint256 constant K1_PK = 0xB0B1;
    uint256 constant K2_PK = 0xB0B2;
    uint256 constant GIVER_PK = 0xC0FFEE;

    function _sig(uint256 pk, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _shake(
        uint256 id,
        uint256 keyPk,
        uint256 nextPk,
        address payee,
        uint16 claim,
        uint16 next
    ) internal view returns (SignedShake memory ss, bytes32 shakeHash) {
        Shake memory s = Shake(vm.addr(nextPk), payee, claim, next, bytes32(0));
        shakeHash = shakeStructHash(core, id, s);
        ss = SignedShake(s, _sig(keyPk, digestOf(address(core), shakeHash)));
    }

    function _give(
        uint256 id,
        uint256 lastPk,
        uint256 giverPk,
        address payee,
        uint16 claim,
        bytes32 routeHash
    ) internal view returns (SignedGive memory sg) {
        Give memory g = Give(vm.addr(giverPk), payee, claim, routeHash, bytes32(0));
        bytes32 d = digestOf(address(core), giveStructHash(core, id, g));
        sg = SignedGive(g, _sig(lastPk, d), _sig(giverPk, d));
    }

    /// root -> k1 (payee s1, keeps 10%) -> k2 (payee s2, keeps 5%) -> giver 85%
    function _route2(
        uint256 id,
        address s1,
        address s2,
        address givePayee
    ) internal view returns (SignedShake[] memory shakes, SignedGive memory sg) {
        shakes = new SignedShake[](2);
        bytes32 h1;
        bytes32 h2;
        (shakes[0], h1) = _shake(id, ROOT_PK, K1_PK, s1, 10_000, 9_000);
        (shakes[1], h2) = _shake(id, K1_PK, K2_PK, s2, 9_000, 8_500);
        bytes32 rh = keccak256(abi.encode(keccak256(abi.encode(bytes32(0), h1)), h2));
        sg = _give(id, K2_PK, GIVER_PK, givePayee, 8_500, rh);
    }
}

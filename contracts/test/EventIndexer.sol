// SPDX-License-Identifier: MIT
pragma solidity 0.8.35;

import {Vm} from "forge-std/Vm.sol";
import {HandView, ThankView} from "./Helpers.sol";

/// An outside reader that knows Core only by its logs and the time of each block, as an indexer
/// does. It rebuilds every Hand, everything pending and what each address received from Core.
/// On the way it checks the order `thank` documents: each payout right after the event it pays.
/// The event and type strings are written out by hand, so the test pins them.
contract EventIndexer {
    bytes32 constant RAISED = keccak256("Raised(uint256,address,address,uint256,uint40,address,uint16,uint16,bytes32)");
    bytes32 constant EXTENDED = keccak256("Extended(uint256,uint40)");
    bytes32 constant FUNDED = keccak256("Funded(uint256,uint256,uint256)");
    bytes32 constant SHAKEN = keccak256("Shaken(uint256,address,uint256,uint256,address,uint16,uint16,bytes32)");
    bytes32 constant GIVEN = keccak256("Given(uint256,address,address,uint256,uint16,bytes32,bytes32)");
    bytes32 constant THANKED = keccak256("Thanked(uint256,address,uint256,bytes32)");
    bytes32 constant REFUNDED = keccak256("Refunded(uint256,address,uint256)");
    bytes32 constant PAID = keccak256("Paid(uint256,address,address,uint256)");
    bytes32 constant PENDING = keccak256("Pending(uint256,address,address,uint256)");
    bytes32 constant WITHDRAWN = keccak256("Withdrawn(address,address,uint256,address)");

    bytes32 constant HAND_TYPEHASH = keccak256(
        "Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
    );
    bytes32 constant GIVE_TYPEHASH = keccak256(
        "Give(Hand hand,address signer,address payee,uint16 claimBps,bytes32 routeHash,bytes32 dataHash)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"
    );

    address public immutable core;
    uint256 public handsCount;
    uint256 public thanksCount;
    uint256 public refundsCount;
    mapping(uint256 handId => HandView) internal hands;
    mapping(uint256 handId => ThankView) internal thanks;
    mapping(address token => mapping(address payee => uint256)) public pending;
    mapping(address token => mapping(address to => uint256)) public received;

    // The thank being read: its Hand, the next Shake's place and what the Shakes have left so far.
    uint256 thanking;
    uint256 nextPosition;
    uint256 rest;
    // The payout the last event announced and the next one must be.
    bool owed;
    uint256 owedHand;
    address owedPayee;
    uint256 owedAmount;

    constructor(address core_) {
        core = core_;
    }

    function hand(uint256 handId) external view returns (HandView memory) {
        return hands[handId];
    }

    function thank(uint256 handId) external view returns (ThankView memory) {
        return thanks[handId];
    }

    /// Reads one transaction's logs, with the time of its block.
    function ingest(Vm.Log[] memory logs, uint256 time) external {
        for (uint256 index; index < logs.length; ++index) {
            if (logs[index].emitter != core) continue;
            _read(logs[index], time);
        }
        require(!owed, "a payout is missing");
        require(thanking == 0, "a thank ended without its Give");
    }

    function _read(Vm.Log memory log, uint256 time) private {
        bytes32 topic = log.topics[0];
        if (topic == PAID || topic == PENDING) return _payout(log, topic == PAID);
        require(!owed, "a payout is missing");
        if (topic == SHAKEN) return _shaken(log);
        if (topic == GIVEN) return _given(log);
        require(thanking == 0, "a thank ended without its Give");
        if (topic == RAISED) return _raised(log, time);
        if (topic == EXTENDED) return _extended(log);
        if (topic == FUNDED) return _funded(log);
        if (topic == THANKED) return _closed(log, time, true);
        if (topic == REFUNDED) return _closed(log, time, false);
        if (topic == WITHDRAWN) return _withdrawn(log);
        revert("an event this reader does not know");
    }

    function _raised(Vm.Log memory log, uint256 time) private {
        uint256 handId = uint256(log.topics[1]);
        require(handId == handsCount + 1, "Hands are numbered one after another");
        handsCount = handId;
        HandView storage rebuilt = hands[handId];
        rebuilt.raiser = _address(log.topics[2]);
        rebuilt.token = _address(log.topics[3]);
        rebuilt.openedAt = uint40(time);
        RaisedTerms memory terms = abi.decode(log.data, (RaisedTerms));
        rebuilt.reward = terms.reward;
        rebuilt.expiry = terms.expiry;
        rebuilt.rootKey = terms.rootKey;
        rebuilt.minClaimBps = terms.minClaimBps;
        rebuilt.payoutGasK = terms.payoutGasK;
        rebuilt.dataHash = terms.dataHash;
    }

    /// The fields of `Raised` that are not topics, in their order.
    struct RaisedTerms {
        uint256 reward;
        uint40 expiry;
        address rootKey;
        uint16 payoutGasK;
        uint16 minClaimBps;
        bytes32 dataHash;
    }

    /// The expiry moves later; `Raised` names the first one.
    function _extended(Vm.Log memory log) private {
        HandView storage rebuilt = hands[uint256(log.topics[1])];
        uint40 expiry = abi.decode(log.data, (uint40));
        require(expiry > rebuilt.expiry, "an expiry only moves later");
        rebuilt.expiry = expiry;
    }

    /// The reward grows by the amount; `Raised` names the first reward.
    function _funded(Vm.Log memory log) private {
        HandView storage rebuilt = hands[uint256(log.topics[1])];
        (uint256 amount, uint256 reward) = abi.decode(log.data, (uint256, uint256));
        require(reward == rebuilt.reward + amount, "the reward grows by the amount added");
        rebuilt.reward = reward;
    }

    /// `Thanked` opens the reading of a route; `Refunded` announces the payout to the raiser.
    function _closed(Vm.Log memory log, uint256 time, bool thanked) private {
        uint256 handId = uint256(log.topics[1]);
        HandView storage rebuilt = hands[handId];
        require(_address(log.topics[2]) == rebuilt.token, "the closing event names the Hand's token");
        require(abi.decode(log.data, (uint256)) == rebuilt.reward, "the closing event names the whole reward");
        rebuilt.closedAt = uint40(time);
        if (thanked) {
            ++thanksCount;
            (, thanks[handId].dataHash) = abi.decode(log.data, (uint256, bytes32));
            thanking = handId;
            nextPosition = 0;
            rest = rebuilt.reward;
        } else {
            ++refundsCount;
            _owe(handId, rebuilt.raiser, rebuilt.reward);
        }
    }

    function _shaken(Vm.Log memory log) private {
        uint256 handId = uint256(log.topics[1]);
        require(handId == thanking, "a Shake belongs to the thank being read");
        (uint256 position, uint256 margin,,,,) =
            abi.decode(log.data, (uint256, uint256, address, uint16, uint16, bytes32));
        require(position == nextPosition++, "Shakes come in the order of the route");
        rest -= margin;
        _owe(handId, _address(log.topics[2]), margin);
    }

    function _given(Vm.Log memory log) private {
        uint256 handId = uint256(log.topics[1]);
        require(handId == thanking, "the Give belongs to the thank being read");
        address signer = _address(log.topics[2]);
        address payee = _address(log.topics[3]);
        (uint256 amount, uint16 claimBps, bytes32 routeHash, bytes32 dataHash) =
            abi.decode(log.data, (uint256, uint16, bytes32, bytes32));
        require(amount == rest, "the giver gets what the Shakes left");
        thanks[handId].giveHash =
            keccak256(abi.encode(GIVE_TYPEHASH, _handHash(handId), signer, payee, claimBps, routeHash, dataHash));
        thanks[handId].giver = signer;
        thanks[handId].claimBps = claimBps;
        thanks[handId].shakesCount = uint32(nextPosition);
        thanking = 0;
        _owe(handId, payee, amount);
    }

    function _payout(Vm.Log memory log, bool paid) private {
        uint256 handId = uint256(log.topics[1]);
        address token = _address(log.topics[2]);
        address payee = _address(log.topics[3]);
        uint256 amount = abi.decode(log.data, (uint256));
        require(owed && handId == owedHand, "a payout follows the event it pays");
        require(
            token == hands[handId].token && payee == owedPayee && amount == owedAmount,
            "the payout is the one announced"
        );
        owed = false;
        if (paid) received[token][payee] += amount;
        else pending[token][payee] += amount;
    }

    function _withdrawn(Vm.Log memory log) private {
        address token = _address(log.topics[1]);
        address payee = _address(log.topics[2]);
        (uint256 amount, address to) = abi.decode(log.data, (uint256, address));
        require(amount != 0 && amount <= pending[token][payee], "withdraw sends a part of what waits, or all of it");
        pending[token][payee] -= amount;
        received[token][to] += amount;
    }

    /// A payout of zero is not logged.
    function _owe(uint256 handId, address payee, uint256 amount) private {
        if (amount == 0) return;
        owed = true;
        owedHand = handId;
        owedPayee = payee;
        owedAmount = amount;
    }

    function _handHash(uint256 handId) private view returns (bytes32) {
        HandView storage rebuilt = hands[handId];
        return keccak256(
            abi.encode(
                HAND_TYPEHASH,
                handId,
                rebuilt.raiser,
                rebuilt.token,
                rebuilt.rootKey,
                rebuilt.payoutGasK,
                rebuilt.minClaimBps,
                rebuilt.dataHash
            )
        );
    }

    function _address(bytes32 topic) private pure returns (address) {
        return address(uint160(uint256(topic)));
    }
}

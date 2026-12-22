// SPDX-License-Identifier: MIT
pragma solidity 0.8.39;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";

import {IAHandSignalsMeta} from "./AHandSignals.sol";

/// @title  AHandSignalsMeta
/// @notice How the Signals look to a wallet or a marketplace: the name of the collection, and
///         for each Signal a name, a description and a picture. A Signal is drawn as its hand
///         and the word for what happened to that hand: a hand raised, shaken, given and thanked,
///         as Core's events name them, a thumb up and a thumb down. The hand is an emoji drawn
///         as text with no font named: whatever draws the picture picks the font. A colour emoji font draws the
///         hand in its own colours; with no such font it comes out as a light shape, as the word
///         does, or as a box or nothing.
/// @dev    Nothing is kept here and nothing is asked of any other contract: no answer depends
///         on anything but the id, so each is the same for every caller and at any time.
///         AHandSignals, while this is the metadata contract it asks, passes these answers on;
///         its owner can name another instead, and this one cannot be changed. The six ids are
///         AHandSignals' own, written out again: the tests ask for each by AHandSignals' own
///         constant and fail if any of them differs.
contract AHandSignalsMeta is IAHandSignalsMeta {
    uint256 private constant SIGNAL_RAISE = 1;
    uint256 private constant SIGNAL_SHAKE = 2;
    uint256 private constant SIGNAL_GIVE = 3;
    uint256 private constant SIGNAL_THANK = 4;
    uint256 private constant SIGNAL_UP = 5;
    uint256 private constant SIGNAL_DOWN = 6;

    // The picture of a Signal: a dark square of 350 by 350, the hand large a little above the
    // middle, the word small near the bottom. Both are light, so that a hand drawn in one
    // colour still shows on the dark.
    string private constant OPENING =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 350 350" width="350" height="350">';
    string private constant BACKGROUND = '<rect width="100%" height="100%" fill="#101014"/>';
    string private constant HAND = '<text x="50%" y="54%" font-size="160" fill="#eeeeee" text-anchor="middle">';
    string private constant WORD =
        '<text x="50%" y="88%" font-size="22" fill="#eeeeee" text-anchor="middle" font-family="monospace">';

    /// @dev The same for every Signal.
    string private constant DESCRIPTION = "aHand soulbound signal";

    /// @notice The name, the description and the picture of the Signals of `id`: a JSON document
    ///         carried in the URI itself, a `data:` URI, with the picture, an SVG, carried in it
    ///         the same way. For an id AHandSignals does not mint the answer is empty.
    function uri(uint256 id) external pure returns (string memory) {
        (string memory emoji, string memory title) = _meta(id);
        if (bytes(emoji).length == 0) return "";

        string memory svg = string.concat(OPENING, BACKGROUND, HAND, emoji, "</text>", WORD, title, "</text></svg>");
        string memory picture = string.concat("data:image/svg+xml;base64,", Base64.encode(bytes(svg)));
        string memory name_ = string.concat(emoji, " ", title);
        string memory json =
            string.concat('{"name":"', name_, '","description":"', DESCRIPTION, '","image":"', picture, '"}');

        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    /// @notice The name of all the Signals together, as a collection.
    function name() external pure returns (string memory) {
        return "aHand Signals";
    }

    /// @dev The hand of the Signals of `id` and the word for what happened to it; both empty
    ///      for any other id.
    function _meta(uint256 id) private pure returns (string memory emoji, string memory title) {
        if (id == SIGNAL_RAISE) return (unicode"✋", "Raised");
        if (id == SIGNAL_SHAKE) return (unicode"🤝", "Shaken");
        if (id == SIGNAL_GIVE) return (unicode"🙌", "Given");
        if (id == SIGNAL_THANK) return (unicode"🙏", "Thanked");
        if (id == SIGNAL_UP) return (unicode"👍", "Up");
        if (id == SIGNAL_DOWN) return (unicode"👎", "Down");
        return ("", "");
    }
}

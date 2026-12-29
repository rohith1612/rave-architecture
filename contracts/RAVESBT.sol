// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "./Groth16Verifier.sol";

/// @title RAVE Verified Purchase Soulbound Badge
/// @notice Verifies a Groth16 purchase commitment proof on-chain and mints a
///         non-transferable (ERC-5192 style) badge. Only [commitment, nullifier]
///         are public; the Order ID and nonce never leave the user's browser.
contract RAVESBT is Groth16Verifier {
    struct Badge {
        bool hasBadge;
        uint256 tokenId;
        uint256 blockNumber;
        uint256 commitment;
        bytes32 nullifierHash;
    }

    uint256 public badgeCounter;
    mapping(address => Badge) public userBadges;
    mapping(bytes32 => bool) public usedNullifiers;
    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;

    event VerifiedPurchaseMinted(
        address indexed user,
        uint256 indexed tokenId,
        bytes32 indexed nullifierHash,
        uint256 commitment,
        uint256 blockNumber
    );

    /// @notice ERC-5192: soulbound tokens are permanently locked.
    function locked(uint256) external pure returns (bool) {
        return true;
    }

    function balanceOf(address owner) external view returns (uint256) {
        require(owner != address(0), "Zero address");
        return _balances[owner];
    }

    function ownerOf(uint256 tokenId) external view returns (address) {
        address owner = _owners[tokenId];
        require(owner != address(0), "Badge does not exist");
        return owner;
    }

    /// @param _pA, _pB, _pC Groth16 proof elements
    /// @param _pubSignals [commitment, nullifier] from the circuit
    function verifyAndMint(
        uint[2] calldata _pA,
        uint[2][2] calldata _pB,
        uint[2] calldata _pC,
        uint[2] calldata _pubSignals
    ) external returns (uint256 tokenId) {
        require(!userBadges[msg.sender].hasBadge, "Badge already issued to this address");

        // The nullifier is a circuit output, so it cannot be decoupled from the proof.
        bytes32 nullifierHash = bytes32(_pubSignals[1]);
        require(!usedNullifiers[nullifierHash], "Nullifier already used");
        // External self-call: snarkjs's generated verifyProof uses raw assembly
        // `return` on failure, which would otherwise abort the entire transaction.
        require(this.verifyProof(_pA, _pB, _pC, _pubSignals), "Invalid ZK Proof");

        usedNullifiers[nullifierHash] = true;
        tokenId = ++badgeCounter;
        _owners[tokenId] = msg.sender;
        _balances[msg.sender] += 1;

        userBadges[msg.sender] = Badge({
            hasBadge: true,
            tokenId: tokenId,
            blockNumber: block.number,
            commitment: _pubSignals[0],
            nullifierHash: nullifierHash
        });

        emit VerifiedPurchaseMinted(
            msg.sender, tokenId, nullifierHash, _pubSignals[0], block.number
        );
    }

    function getBadgeStatus(address _user)
        external
        view
        returns (bool hasBadge, uint256 tokenId, uint256 blockNumber, bytes32 nullifierHash)
    {
        Badge memory b = userBadges[_user];
        return (b.hasBadge, b.tokenId, b.blockNumber, b.nullifierHash);
    }
}

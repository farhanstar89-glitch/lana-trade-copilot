// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title TradeJournal
/// @notice On-chain audit trail for the Lana Trade Copilot (HSK Chain Horizon
/// Hackathon, Track 1: AI Agent Trading).
/// @dev Minimal, dependency-free, cheap on an OP-stack L2. Every signal,
/// decision and trade the agent makes is recorded here so judges can verify
/// from the block explorer — via events — that the agent really traded and
/// really obeyed its guardrails, without decoding storage.
/// Only the owner (deployer) or an agent address set by the owner may write.
/// No payable functions, no admin backdoors beyond owner-managed agent address.
contract TradeJournal {
    // ------------------------------------------------------------------------
    // Types
    // ------------------------------------------------------------------------

    /// @notice Trade direction.
    enum Direction {
        BUY,
        SELL
    }

    /// @notice Outcome of a guardrailed decision.
    enum Action {
        EXECUTED,
        BLOCKED,
        SKIPPED
    }

    /// @notice Kind of journal entry.
    enum Kind {
        SIGNAL,
        DECISION,
        TRADE
    }

    /// @notice One journal entry. Fields unused by a given kind are zero/empty.
    struct Entry {
        Kind kind;
        address pool;
        string pair; // e.g. "USDT/WHSK"
        Direction direction;
        uint256 confidenceBps; // signal only, 0-10000
        string reason; // signal/decision reason; empty for trades
        Action action; // decision only
        uint256 size; // decision only: planned size (tokenIn, smallest unit)
        uint256 amountIn; // trade only: tokenIn actually spent
        uint256 amountOut; // trade only: tokenOut actually received
        bytes32 txRef; // trade only: tx hash of the swap
        uint256 timestamp;
        address writer;
    }

    // ------------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------------

    /// @notice Contract owner (deployer). Can set/revoke the agent address.
    address public owner;

    /// @notice Authorized agent address (the off-chain copilot wallet).
    /// Zero address means no separate agent is authorized; the owner can
    /// still write entries directly.
    address public agent;

    /// @notice All journal entries, in append order.
    Entry[] private entries;

    /// @notice Entry indices per pool, for cheap per-pool lookups.
    mapping(address => uint256[]) private entriesByPoolIndex;

    // ------------------------------------------------------------------------
    // Events (the explorer-readable trail)
    // ------------------------------------------------------------------------

    event SignalRecorded(
        uint256 indexed index,
        address indexed pool,
        string pair,
        Direction direction,
        uint256 confidenceBps,
        string reason,
        uint256 timestamp,
        address indexed writer
    );

    event DecisionRecorded(
        uint256 indexed index,
        address indexed pool,
        string pair,
        Direction direction,
        uint256 size,
        Action action,
        string reason,
        uint256 timestamp,
        address indexed writer
    );

    event TradeRecorded(
        uint256 indexed index,
        address indexed pool,
        string pair,
        Direction direction,
        uint256 amountIn,
        uint256 amountOut,
        bytes32 txRef,
        uint256 timestamp,
        address indexed writer
    );

    event AgentSet(address indexed previousAgent, address indexed newAgent);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // ------------------------------------------------------------------------
    // Modifiers
    // ------------------------------------------------------------------------

    modifier onlyOwner() {
        require(msg.sender == owner, "TradeJournal: caller is not the owner");
        _;
    }

    modifier onlyWriter() {
        require(
            msg.sender == owner || (agent != address(0) && msg.sender == agent),
            "TradeJournal: caller is not the owner or authorized agent"
        );
        _;
    }

    // ------------------------------------------------------------------------
    // Constructor / admin
    // ------------------------------------------------------------------------

    constructor() {
        owner = msg.sender;
    }

    /// @notice Set (or clear, with address(0)) the authorized agent address.
    function setAgent(address newAgent) external onlyOwner {
        address previousAgent = agent;
        agent = newAgent;
        emit AgentSet(previousAgent, newAgent);
    }

    /// @notice Transfer ownership to a new owner.
    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "TradeJournal: new owner is zero address");
        address previousOwner = owner;
        owner = newOwner;
        emit OwnershipTransferred(previousOwner, newOwner);
    }

    // ------------------------------------------------------------------------
    // Writes — signals, decisions, trades
    // ------------------------------------------------------------------------

    /// @notice Record a trading signal with its confidence and reason.
    function recordSignal(
        address pool,
        string calldata pair,
        Direction direction,
        uint256 confidenceBps,
        string calldata reason
    ) external onlyWriter returns (uint256 index) {
        require(pool != address(0), "TradeJournal: pool is zero address");
        require(bytes(pair).length > 0, "TradeJournal: pair is empty");
        require(confidenceBps <= 10_000, "TradeJournal: confidenceBps > 10000");
        require(bytes(reason).length > 0, "TradeJournal: reason is empty");

        index = entries.length;
        entries.push(
            Entry({
                kind: Kind.SIGNAL,
                pool: pool,
                pair: pair,
                direction: direction,
                confidenceBps: confidenceBps,
                reason: reason,
                action: Action.SKIPPED,
                size: 0,
                amountIn: 0,
                amountOut: 0,
                txRef: bytes32(0),
                timestamp: block.timestamp,
                writer: msg.sender
            })
        );
        entriesByPoolIndex[pool].push(index);

        emit SignalRecorded(
            index, pool, pair, direction, confidenceBps, reason, block.timestamp, msg.sender
        );
    }

    /// @notice Record a guardrailed decision: EXECUTED, BLOCKED or SKIPPED,
    /// with the planned size and the reason.
    function recordDecision(
        address pool,
        string calldata pair,
        Direction direction,
        uint256 size,
        Action action,
        string calldata reason
    ) external onlyWriter returns (uint256 index) {
        require(pool != address(0), "TradeJournal: pool is zero address");
        require(bytes(pair).length > 0, "TradeJournal: pair is empty");
        require(bytes(reason).length > 0, "TradeJournal: reason is empty");

        index = entries.length;
        entries.push(
            Entry({
                kind: Kind.DECISION,
                pool: pool,
                pair: pair,
                direction: direction,
                confidenceBps: 0,
                reason: reason,
                action: action,
                size: size,
                amountIn: 0,
                amountOut: 0,
                txRef: bytes32(0),
                timestamp: block.timestamp,
                writer: msg.sender
            })
        );
        entriesByPoolIndex[pool].push(index);

        emit DecisionRecorded(
            index, pool, pair, direction, size, action, reason, block.timestamp, msg.sender
        );
    }

    /// @notice Record an executed trade: amounts actually swapped plus the
    /// swap transaction hash as a bytes32 reference.
    function recordTrade(
        address pool,
        string calldata pair,
        Direction direction,
        uint256 amountIn,
        uint256 amountOut,
        bytes32 txRef
    ) external onlyWriter returns (uint256 index) {
        require(pool != address(0), "TradeJournal: pool is zero address");
        require(bytes(pair).length > 0, "TradeJournal: pair is empty");
        require(amountIn > 0, "TradeJournal: amountIn is zero");
        require(txRef != bytes32(0), "TradeJournal: txRef is zero");

        index = entries.length;
        entries.push(
            Entry({
                kind: Kind.TRADE,
                pool: pool,
                pair: pair,
                direction: direction,
                confidenceBps: 0,
                reason: "",
                action: Action.EXECUTED,
                size: 0,
                amountIn: amountIn,
                amountOut: amountOut,
                txRef: txRef,
                timestamp: block.timestamp,
                writer: msg.sender
            })
        );
        entriesByPoolIndex[pool].push(index);

        emit TradeRecorded(
            index, pool, pair, direction, amountIn, amountOut, txRef, block.timestamp, msg.sender
        );
    }

    // ------------------------------------------------------------------------
    // Views
    // ------------------------------------------------------------------------

    /// @notice Total number of journal entries.
    function entryCount() external view returns (uint256) {
        return entries.length;
    }

    /// @notice Full entry at index `i`.
    function getEntry(uint256 i) external view returns (Entry memory) {
        require(i < entries.length, "TradeJournal: index out of bounds");
        return entries[i];
    }

    /// @notice Entry indices recorded for a given pool, in append order.
    function getEntryIndicesByPool(address pool) external view returns (uint256[] memory) {
        return entriesByPoolIndex[pool];
    }

    /// @notice Full entries recorded for a given pool, in append order.
    function getEntriesByPool(address pool) external view returns (Entry[] memory) {
        uint256[] storage indices = entriesByPoolIndex[pool];
        Entry[] memory result = new Entry[](indices.length);
        for (uint256 i = 0; i < indices.length; i++) {
            result[i] = entries[indices[i]];
        }
        return result;
    }
}

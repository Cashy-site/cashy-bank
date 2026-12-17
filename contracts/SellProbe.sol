// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

/// @notice Sell test for Based Bank. NEVER deployed and never signed.
/// The /api/selltest proxy puts this code at the seller's own address as an `eth_call` state
/// override, then calls `probe`. Running as the seller, it approves the router for exactly
/// `amount`, runs the real KyberSwap swap calldata built for the seller, and reports how much
/// of `tokenOut` arrived. Nothing is broadcast: an `eth_call` changes no state on chain.
contract SellProbe {
    function probe(address token, address router, uint256 amount, bytes calldata swapData, address tokenOut)
        external
        returns (uint8 stage, uint256 received)
    {
        // Stage 1: exact-amount approval. Low-level call: some tokens return nothing.
        (bool okApprove,) = token.call(abi.encodeWithSelector(0x095ea7b3, router, amount));
        if (!okApprove) return (1, 0);

        uint256 before = _balance(tokenOut);
        // Stage 2: the swap itself, exactly as the wallet would send it.
        (bool okSwap,) = router.call(swapData);
        if (!okSwap) return (2, 0);

        uint256 afterBal = _balance(tokenOut);
        return (0, afterBal > before ? afterBal - before : 0);
    }

    function _balance(address token) private view returns (uint256 b) {
        (bool ok, bytes memory ret) = token.staticcall(abi.encodeWithSelector(0x70a08231, address(this)));
        if (ok && ret.length >= 32) b = abi.decode(ret, (uint256));
    }
}

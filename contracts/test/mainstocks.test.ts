import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";

const DEAD = "0x000000000000000000000000000000000000dEaD";
const E = (n: string | number) => ethers.parseEther(String(n));

describe("MainBuybackBurn (Ink, Uniswap)", () => {
  async function setup(route: 0 | 1) {
    const [owner, keeper, rando] = await ethers.getSigners();
    const main = await ethers.deployContract("MockERC20", ["MainStocks", "MAIN", 18, E(1_000_000_000)]);
    const weth = await ethers.deployContract("MockERC20", ["Wrapped Ether", "WETH", 18, 0]);
    const m = await main.getAddress();
    const w = await weth.getAddress();
    const router =
      route === 0
        ? await ethers.deployContract("MockSwapRouter02", [m, w, E(1000)])
        : await ethers.deployContract("MockV2Router", [m, w, E(1000)]);
    await main.transfer(await router.getAddress(), E(100_000_000));
    const bb = await ethers.deployContract("MainBuybackBurn", [
      m,
      w,
      route,
      await router.getAddress(),
      route === 0 ? 10000 : 0,
      owner.address,
    ]);
    const deadline = async () => (await time.latest()) + 600;
    return { owner, keeper, rando, main, router, bb, deadline };
  }

  for (const route of [0, 1] as const) {
    const name = route === 0 ? "V3 SwapRouter02" : "V2 Router02";

    it(`${name}: buys with ETH it holds and burns everything bought`, async () => {
      const { bb, main, owner, rando, deadline } = await setup(route);
      await expect(rando.sendTransaction({ to: await bb.getAddress(), value: E(2) }))
        .to.emit(bb, "Funded")
        .withArgs(rando.address, E(2));
      await expect(bb.buyback(0, E(1999), await deadline()))
        .to.emit(bb, "BuybackAndBurn")
        .withArgs(owner.address, E(2), E(2000));
      expect(await main.balanceOf(DEAD)).to.equal(E(2000));
      expect(await bb.totalBurned()).to.equal(E(2000));
      expect(await bb.totalEthSpent()).to.equal(E(2));
      expect(await ethers.provider.getBalance(await bb.getAddress())).to.equal(0);
    });

    it(`${name}: partial buy, keeper allowed, guards enforced`, async () => {
      const { bb, main, keeper, rando, owner, deadline } = await setup(route);
      await owner.sendTransaction({ to: await bb.getAddress(), value: E(3) });
      await expect(bb.connect(keeper).buyback(E(1), 1, await deadline())).to.be.revertedWithCustomError(bb, "NotKeeper");
      await bb.setKeeper(keeper.address, true);
      await bb.connect(keeper).buyback(E(1), E(1000), await deadline());
      expect(await main.balanceOf(DEAD)).to.equal(E(1000));
      expect(await ethers.provider.getBalance(await bb.getAddress())).to.equal(E(2));

      await expect(bb.connect(rando).buyback(0, 1, await deadline())).to.be.revertedWithCustomError(bb, "NotKeeper");
      await expect(bb.buyback(0, 0, await deadline())).to.be.revertedWithCustomError(bb, "MinOutRequired");
      await expect(bb.buyback(0, 1, (await time.latest()) - 1)).to.be.revertedWithCustomError(bb, "Expired");
      await expect(bb.buyback(E(5), 1, await deadline())).to.be.revertedWithCustomError(bb, "NothingToSpend");
      await expect(bb.buyback(0, E(2001), await deadline())).to.be.reverted; // slippage floor
    });
  }

  it("rejects a bad route config", async () => {
    const [owner] = await ethers.getSigners();
    const a = ethers.Wallet.createRandom().address;
    const b = ethers.Wallet.createRandom().address;
    const F = await ethers.getContractFactory("MainBuybackBurn");
    await expect(ethers.deployContract("MainBuybackBurn", [a, b, 0, b, 0, owner.address])).to.be.revertedWithCustomError(F, "BadFee");
    await expect(ethers.deployContract("MainBuybackBurn", [a, b, 1, b, 3000, owner.address])).to.be.revertedWithCustomError(F, "BadFee");
    await expect(ethers.deployContract("MainBuybackBurn", [a, a, 0, b, 3000, owner.address])).to.be.revertedWithCustomError(F, "SameToken");
    await expect(ethers.deployContract("MainBuybackBurn", [ethers.ZeroAddress, b, 0, b, 3000, owner.address])).to.be.revertedWithCustomError(F, "ZeroAddress");
  });

  it("never releases $MAIN; burns $MAIN sent to it; owner-only admin", async () => {
    const { bb, main, rando } = await setup(0);
    await expect(bb.rescueToken(await main.getAddress(), rando.address, 1)).to.be.revertedWithCustomError(bb, "ProtectedToken");
    await expect(bb.connect(rando).setKeeper(rando.address, true)).to.be.revertedWithCustomError(bb, "OwnableUnauthorizedAccount");
    await main.transfer(await bb.getAddress(), E(5));
    await bb.connect(rando).burnHeldMain();
    expect(await main.balanceOf(DEAD)).to.equal(E(5));
  });
});

describe("MainAirdrop", () => {
  async function setup() {
    const [owner, a, b, c] = await ethers.getSigners();
    const main = await ethers.deployContract("MockERC20", ["MainStocks", "MAIN", 18, E(1_000_000)]);
    const drop = await ethers.deployContract("MainAirdrop", [await main.getAddress(), owner.address]);
    const values: [string, string][] = [
      [a.address, E(100).toString()],
      [b.address, E(250).toString()],
    ];
    const tree = StandardMerkleTree.of(values, ["address", "uint256"]);
    const proof = (addr: string) => {
      for (const [i, v] of tree.entries()) if (v[0] === addr) return tree.getProof(i);
      throw new Error("not in tree");
    };
    return { owner, a, b, c, main, drop, tree, proof };
  }

  it("reserves funds for a round and pays valid claims once", async () => {
    const { main, drop, tree, proof, a, b, c } = await setup();
    await expect(drop.createRound(tree.root, E(350), 0, (await time.latest()) + 3600, "ipfs://list")).to.be
      .revertedWithCustomError(drop, "InsufficientUnreserved");

    await main.transfer(await drop.getAddress(), E(1000));
    await drop.createRound(tree.root, E(350), 0, (await time.latest()) + 3600, "ipfs://list");
    expect(await drop.reserved()).to.equal(E(350));
    expect(await drop.unreserved()).to.equal(E(650));

    // anyone can submit; tokens go to the listed address
    await drop.connect(c).claim(0, a.address, E(100), proof(a.address));
    expect(await main.balanceOf(a.address)).to.equal(E(100));
    await expect(drop.claim(0, a.address, E(100), proof(a.address))).to.be.revertedWithCustomError(
      drop,
      "AlreadyClaimed",
    );
    await expect(drop.claim(0, b.address, E(999), proof(b.address))).to.be.revertedWithCustomError(
      drop,
      "InvalidProof",
    );
    await expect(drop.claim(0, c.address, E(100), proof(a.address))).to.be.revertedWithCustomError(
      drop,
      "InvalidProof",
    );
    await drop.claim(0, b.address, E(250), proof(b.address));
    expect(await drop.reserved()).to.equal(0);
    expect(await drop.totalDistributed()).to.equal(E(350));
  });

  it("locks reserved funds until the window ends, then releases leftovers", async () => {
    const { main, drop, tree, proof, owner, a } = await setup();
    await main.transfer(await drop.getAddress(), E(350));
    const end = (await time.latest()) + 3600;
    await drop.createRound(tree.root, E(350), 0, end, "");
    await expect(drop.withdraw(await main.getAddress(), owner.address, 1)).to.be.revertedWithCustomError(
      drop,
      "InsufficientUnreserved",
    );
    await expect(drop.closeRound(0)).to.be.revertedWithCustomError(drop, "StillOpen");

    await drop.claim(0, a.address, E(100), proof(a.address));
    await time.increaseTo(end + 1);
    await expect(drop.claim(0, a.address, E(100), proof(a.address))).to.be.revertedWithCustomError(drop, "NotOpen");
    await drop.closeRound(0);
    expect(await drop.unreserved()).to.equal(E(250));
    await drop.withdraw(await main.getAddress(), owner.address, E(250));
  });

  it("pushes directly only from the unreserved balance", async () => {
    const { main, drop, tree, a, b, c } = await setup();
    await main.transfer(await drop.getAddress(), E(400));
    await drop.createRound(tree.root, E(350), 0, (await time.latest()) + 3600, "");
    await expect(drop.push([c.address], [E(51)])).to.be.revertedWithCustomError(drop, "InsufficientUnreserved");
    await drop.push([c.address, a.address], [E(30), E(20)]);
    expect(await main.balanceOf(c.address)).to.equal(E(30));
    await expect(drop.connect(b).push([b.address], [1])).to.be.revertedWithCustomError(
      drop,
      "OwnableUnauthorizedAccount",
    );
  });
});

describe("StockGainsUniswapRouter on Ink (SwapRouter02 interface)", () => {
  it("routes a swap through SwapRouter02 using the pool tier found on the V3 factory", async () => {
    const [user] = await ethers.getSigners();
    const tokenIn = await ethers.deployContract("MockERC20", ["USD Coin", "USDC", 18, E(1_000)]);
    const tokenOut = await ethers.deployContract("MockERC20", ["Stock", "STK", 18, E(1_000_000)]);
    const swap = await ethers.deployContract("MockSwapRouter02", [
      await tokenOut.getAddress(),
      await tokenIn.getAddress(),
      E(2),
    ]);
    await tokenOut.transfer(await swap.getAddress(), E(10_000));
    const factory = await ethers.deployContract("MockFactory");
    await factory.set(await tokenIn.getAddress(), await tokenOut.getAddress(), 500, user.address);
    const oracle = await ethers.deployContract("StockOracle");
    const tr = await ethers.deployContract("StockGainsUniswapRouter", [
      await factory.getAddress(),
      await swap.getAddress(),
      await oracle.getAddress(),
    ]);
    await tokenIn.approve(await tr.getAddress(), E(10));
    await tr.swapExactTokensForTokens(E(10), E(19), await tokenIn.getAddress(), await tokenOut.getAddress(), user.address);
    expect(await swap.lastFee()).to.equal(500);
    expect(await tokenOut.balanceOf(user.address)).to.equal(E(1_000_000 - 10_000 + 20));
  });
});

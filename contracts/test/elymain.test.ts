import { expect } from "chai";
import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";

const DEAD = "0x000000000000000000000000000000000000dEaD";
const E = (n: string | number) => ethers.parseEther(String(n));

describe("MainBuybackBurn", () => {
  async function setup() {
    const [owner, keeper, rando] = await ethers.getSigners();
    const main = await ethers.deployContract("MockERC20", ["ElyMain", "MAIN", 18, E(1_000_000_000)]);
    const router = await ethers.deployContract("MockMontraRouter", [await main.getAddress(), E(1000)]);
    await main.transfer(await router.getAddress(), E(100_000_000));
    const hook = await ethers.deployContract("MockMontraHook");
    const bb = await ethers.deployContract("MainBuybackBurn", [
      await main.getAddress(),
      ethers.ZeroAddress,
      await router.getAddress(),
      await hook.getAddress(),
      0x800000,
      200,
      owner.address,
    ]);
    const poolId = await bb.poolId();
    await hook.setRecipient(poolId, await bb.getAddress());
    const deadline = async () => (await time.latest()) + 600;
    return { owner, keeper, rando, main, router, hook, bb, poolId, deadline };
  }

  it("computes the Montra pool key with native HYPE as currency0", async () => {
    const { bb, main, hook } = await setup();
    const key = await bb.poolKey();
    expect(key.currency0).to.equal(ethers.ZeroAddress);
    expect(key.currency1).to.equal(await main.getAddress());
    expect(key.hooks).to.equal(await hook.getAddress());
    expect(await bb.buyZeroForOne()).to.equal(true);
    const expected = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "address", "uint24", "int24", "address"],
        [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
      ),
    );
    expect(await bb.poolId()).to.equal(expected);
    expect(await bb.isFeeRecipient()).to.equal(true);
  });

  it("claims creator fees and burns everything it buys", async () => {
    const { bb, hook, main, poolId, owner, rando, deadline } = await setup();
    await hook.accrue(poolId, { value: E(2) });
    expect(await bb.pendingFees()).to.equal(E(2));

    await expect(bb.connect(rando).claimFees()).to.emit(bb, "FeesClaimed").withArgs(rando.address, E(2));
    expect(await bb.quoteBalance()).to.equal(E(2));

    await expect(bb.connect(owner).buyback(0, E(1999), await deadline()))
      .to.emit(bb, "BuybackAndBurn")
      .withArgs(owner.address, E(2), E(2000));
    expect(await main.balanceOf(DEAD)).to.equal(E(2000));
    expect(await bb.totalBurned()).to.equal(E(2000));
    expect(await bb.quoteBalance()).to.equal(0);
  });

  it("claimAndBuyback does both in one call for a keeper", async () => {
    const { bb, hook, main, poolId, keeper, deadline } = await setup();
    await bb.setKeeper(keeper.address, true);
    await hook.accrue(poolId, { value: E(1) });
    await keeper.sendTransaction({ to: await bb.getAddress(), value: E(1) });
    await bb.connect(keeper).claimAndBuyback(E(1), await deadline());
    expect(await main.balanceOf(DEAD)).to.equal(E(2000));
  });

  it("guards buys: keepers only, slippage floor required, deadline respected", async () => {
    const { bb, rando, owner, deadline } = await setup();
    await owner.sendTransaction({ to: await bb.getAddress(), value: E(1) });
    await expect(bb.connect(rando).buyback(0, 1, await deadline())).to.be.revertedWithCustomError(bb, "NotKeeper");
    await expect(bb.buyback(0, 0, await deadline())).to.be.revertedWithCustomError(bb, "MinOutRequired");
    await expect(bb.buyback(0, 1, (await time.latest()) - 1)).to.be.revertedWithCustomError(bb, "Expired");
    await expect(bb.buyback(0, E(2000), await deadline())).to.be.reverted; // router slippage
  });

  it("can't release $MAIN or HYPE, only hand off the fee stream", async () => {
    const { bb, hook, main, poolId, rando } = await setup();
    await expect(bb.rescueToken(await main.getAddress(), rando.address, 1)).to.be.revertedWithCustomError(
      bb,
      "ProtectedToken",
    );
    await expect(bb.rescueToken(ethers.ZeroAddress, rando.address, 1)).to.be.revertedWithCustomError(
      bb,
      "ProtectedToken",
    );
    await main.transfer(await bb.getAddress(), E(5));
    await bb.connect(rando).burnHeldMain();
    expect(await main.balanceOf(DEAD)).to.equal(E(5));

    await expect(bb.connect(rando).handFeeStreamTo(rando.address)).to.be.revertedWithCustomError(
      bb,
      "OwnableUnauthorizedAccount",
    );
    await bb.handFeeStreamTo(rando.address);
    expect(await hook.recipientOf(poolId)).to.equal(rando.address);
  });
});

describe("MainAirdrop", () => {
  async function setup() {
    const [owner, a, b, c] = await ethers.getSigners();
    const main = await ethers.deployContract("MockERC20", ["ElyMain", "MAIN", 18, E(1_000_000)]);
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

// 分层像素图来自 docs/sketches/4.0/companion-motion.html。沙雀沿用第三版的闭喙造型。
import { memo } from 'react';

export type ArtProps = {
  animal: 'bird' | 'deer' | 'whale';
  state: 'idle' | 'listening' | 'thinking' | 'pending' | 'done' | 'quiet';
};

function Eye({ state }: Pick<ArtProps, 'state'>) {
  if (state === 'quiet') return (
    <path fill="currentColor" d="M0 3h1v1h3V3h1v1H4v1H1V4H0z" />
  );
  if (state === 'done') return (
    <path fill="currentColor" d="M0 3V2h1V1h3v1h1v2H4V3H3V2H2v1H1v1H0Z" />
  );
  return (
    <g className="pet-blink">
      <path fill="currentColor" d={state === 'thinking' ? 'M0 1h2v1h2v2H3v1H0Z' : 'M1 0h2v1h1v3H3v1H1V4H0V1h1Z'} />
      <path fill="#fff" d={state === 'thinking' ? 'M1 2h1v1h-1z' : 'M2 1h1v1h-1z'} />
    </g>
  );
}

function Letter({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path fill="#723921" d="M0 0h12v8H0z" />
      <path fill="#fff9e8" d="M1 1h10v6h-10z" />
      <path fill="#d49356" d="M1 1h2v1h2v1h2V2h2V1h2v1H9v1H7v1H5V3H3V2H1z" />
      <path fill="#d6583e" d="M5 3h2v2h-2z" />
    </g>
  );
}

function Bird({ state }: Pick<ArtProps, 'state'>) {
  return <>
    <path fill="#41261e" d="M18 39h3v5h2v2h-7v-2h2zM28 39h3v5h3v2h-7v-2h1z" />
    <path fill="#bf6c2e" d="M19 42h1v3h-1z" />
    <path fill="#bf6c2e" d="M29 42h1v3h-1z" />
    <g className="pet-tail">
      <g className="pose-1">
        <path fill="#41261e" d="M16 34h-5v-2H8v-2H5v-3H3v-5h2v-2h4v2h2v3h2v2h4z" />
        <path fill="#ffcf73" d="M14 31h-3v-2H8v-2H6v-2H4v-2h2v-2h2v2h2v3h2v2h2Z" />
        <path fill="#bf6c2e" d="M6 24h2v1h-2z" />
        <path fill="#bf6c2e" d="M8 26h2v1h-2z" />
      </g>
      <g className="pose-2">
        <path fill="#41261e" d="M16 34h-5v-2H7v-1H4v-2H2v-5h5v-2h3v2h2v3h4z" />
        <path fill="#ffcf73" d="M14 31h-3v-1H7v-1H4v-1H3v-3h5v-2h1v2h2v3h3z" />
        <path fill="#bf6c2e" d="M5 26h4v1h-4z" />
        <path fill="#bf6c2e" d="M9 27h2v1h-2z" />
      </g>
      <g className="pose-3">
        <path fill="#41261e" d="M16 34h-4v-3H9v-3H7v-4H6v-5h2v-2h4v3h2v6h3z" />
        <path fill="#ffcf73" d="M14 30h-2v-2h-2v-4H8v-2H7v-2h2v-2h2v3h2v5h1z" />
        <path fill="#bf6c2e" d="M9 22h2v1h-2z" />
        <path fill="#bf6c2e" d="M11 24h2v1h-2z" />
      </g>
    </g>
    <g className="pet-breath">
      <path fill="#41261e" d="M11 29h2v-6h3v-4h4v-3h12v3h4v6h2v4h1v7h-2v3h-3v2h-4v2H19v-1h-4v-2h-4z" />
      <path fill="#eda547" d="M12 30h2v-6h3v-4h4v-3h10v3h4v6h2v4h1v5h-2v3h-3v2h-4v2h-9v-1h-4v-2h-4Z" />
      <path fill="#f3c990" d="M17 38h5V22h12v4h2v4h2v5h-2v3h-3v2h-4v2h-9v-1h-3Z" />
      <path fill="#fff1cd" d="M22 36h3V21h8v4h2v3h1v7h-2v2h-3v2h-7v-1h-2z" />
      <path fill="#b56d22" d="M28 29h5v1h-1v1h-1v2h1v1h1v1h-5v-1h1v-1h1v-2h-1v-1h-1z" />
      <g className="pet-head">
        {state === 'listening' ? <g>
          <path fill="#41261e" d="M25 11V7h1V4h4v3h1v4z" />
          <path fill="#ffcf73" d="M27 5h2v4h-2z" />
          <path fill="#eda547" d="M26 8h4v3h-4z" />
        </g> : <g>
          <path fill="#41261e" d="M26 12V8h-2V6h5v1h2v4z" />
          <path fill="#ffcf73" d="M26 7h2v2h-2z" />
          <path fill="#eda547" d="M28 8h2v3h-2z" />
        </g>}
        <path fill="#41261e" d="M12 28h1v-6h2v-4h2v-3h3v-3h4v-2h7v1h3v2h2v3h2v7h-2v2H23v-1h-7v4Z" />
        <path fill="#eda547" d="M13 29h1v-6h2v-4h2v-3h3v-3h4v-2h6v1h2v2h2v3h2v6h-2v3H24v-2h-5v2h-4v3z" />
        <path fill="#d88936" d="M14 28v-5h2v-4h2v-3h3v-3h4v-1h3v1h-3v2h-3v2h-2v3h-2v4h-2v4Z" />
        <path fill="#ffcf73" d="M27 12h4v1h2v1h-3v-1h-3z" />
        <path fill="#fff1cd" d="M20 23h2v-2h2v-2h2v-2h3v-1h4v2h2v2h1v4h-1v3H25v-2h-5Z" />
        <path fill="#f5c288" d="M25 23h3v1h-3z" />
        <g transform="translate(29 17)"><Eye state={state} /></g>
        <path fill="#41261e" d="M35 21h1v-2h3v1h2v1h2v2h-5v1h-2v-1h-1z" />
        <path fill="#e58536" d="M37 20h2v1h-2z" />
        <path fill="#d86d27" d="M36 21h5v1h-5z" />
        {state === 'pending' && <Letter x={36} y={23} />}
      </g>
      <g className="pet-wing">
        <g className="pose-1">
          <path fill="#123a3b" d="M9 34h2v-3h3v-2h3v-2h3v-2h3v-1h4v2h1v5h-2v3h-3v2h-4v2h-8v-1H9Z" />
          <path fill="#145c5d" d="M11 34h2v-3h3v-1h2v-2h3v-2h3v-1h2v5h-2v3h-4v2h-9Z" />
          <path fill="#66c5b6" d="M10 35h5v-1h4v-1h3v-2h1v2h-2v2h-4v1h-7zM14 32h3v-1h3v-1h1v2h-3v1h-4z" />
        </g>
        <g className="pose-2">
          <path fill="#123a3b" d="M8 27h6v1h6v-2h3v-1h4v2h1v5h-2v2h-4v2h-8v-1h-4v-2H8Z" />
          <path fill="#145c5d" d="M9 28h4v1h8v-2h3v-1h2v6h-4v2h-9v-1h-3Z" />
          <path fill="#66c5b6" d="M9 29h3v1h7v1h-7v-1H9zM11 32h7v1h-7z" />
        </g>
        <g className="pose-3">
          <path fill="#123a3b" d="M25 25h-4v-2h-4v-3h-4v-3H9v-2H5v5h1v4h2v3h2v3h4v2h6v1h5v-2h2v-4h-2Z" />
          <path fill="#145c5d" d="M24 26h-4v-2h-4v-3h-4v-3H8v-2H6v3h1v4h2v3h2v3h4v2h9v-1h2v-2Z" />
          <path fill="#66c5b6" d="M6 17h2v2h3v2h2v2h-2v-2H8v-2H6zM8 22h2v2h2v2h3v1h-4v-2H9z" />
        </g>
      </g>
    </g>
  </>;
}

function Deer({ state }: Pick<ArtProps, 'state'>) {
  return <>
    <path fill="#41261e" d="M12 37h4v9h-4zM27 36h4v10h-4z" />
    <path fill="#bf6c2e" d="M13 38h2v6h-2z" />
    <path fill="#bf6c2e" d="M28 39h2v5h-2z" />
    <path fill="#41261e" d="M16 38h3v7h-3zM24 36h3v9h-3z" />
    <path fill="#935129" d="M17 39h1v4h-1z" />
    <path fill="#935129" d="M25 38h1v5h-1z" />
    <g className="pet-tail">
      <g className="pose-1">
        <path fill="#41261e" d="M14 36H9v-2H7v-2H5v-5h5v2h2v2h2Z" />
        <path fill="#fff1cd" d="M13 34h-3v-1H8v-2H6v-3h3v2h2v2h2Z" />
      </g>
      <g className="pose-2">
        <path fill="#41261e" d="M14 36H8v-1H5v-2H3v-4h6v1h3v2h2Z" />
        <path fill="#fff1cd" d="M12 34H8v-1H6v-1H4v-2h4v1h3Z" />
      </g>
      <g className="pose-3">
        <path fill="#41261e" d="M11 34H9v-7h1v-3h4v2h2v7Z" />
        <path fill="#fff1cd" d="M10 27h4v5h-4z" />
        <path fill="#fff1cd" d="M11 25h2v2h-2z" />
      </g>
    </g>
    <g className="pet-breath">
      <path fill="#41261e" d="M10 33h2v-3h3v-1h6v-7h10v5h2v10h-2v4H13v-2h-3z" />
      <path fill="#c27342" d="M11 34h2v-3h3v-1h6v-7h8v5h2v8h-2v4H14v-2h-3Z" />
      <path fill="#e19a5c" d="M12 34h2v-3h8v-5h6v10h-4v2H12z" />
      <path fill="#fff1cd" d="M17 38h6v-2h2v-5h5v5h-2v3h-3v1h-8z" />
      <path fill="#fff1cd" d="M15 32h2v1h-2z" />
      <path fill="#fff1cd" d="M19 33h2v2h-2z" />
      <path fill="#fff1cd" d="M14 35h2v1h-2z" />
      <g className="pet-head">
        <path fill="#41261e" d="M20 19v-4h-3v-2h-3v-3h-2V6h2v3h2v2h2V5h2v4h2v2h-2v2h2v4h8v-4h2V9h-1V6h2v2h1v3h2V9h2V6h2v4h-2v3h-3v2h-3v5Z" />
        <path fill="#995533" d="M18 11h1v3h-1z" />
        <path fill="#995533" d="M32 12h1v2h-1z" />
        <g className="pet-ears">
          <g className="pose-1">
            <path fill="#41261e" d="M21 21h-7v-2h-3v-2H9v-5h5v1h3v2h3v3h12v-3h4v-2h6v5h-2v2h-4v1h-3z" />
            <path fill="#e59965" d="M19 20h-4v-2h-3v-2h-2v-3h3v1h3v2h2v1h1ZM34 19v-3h3v-2h4v3h-2v2z" />
            <path fill="#ffd1a3" d="M12 15h3v2h-3z" />
          </g>
          <g className="pose-2">
            <path fill="#41261e" d="M21 20h-8v-1H9v-2H7v-3h8v1h3v2h15v-2h6v1h4v3h-3v2h-7z" />
            <path fill="#edac7d" d="M10 16h7v2h-7z" />
            <path fill="#edac7d" d="M35 17h6v2h-6z" />
          </g>
          <g className="pose-3">
            <path fill="#41261e" d="M21 21h-5v-2h-3v-3h-2v-6h4v2h2v2h2v3h14v-4h3v-2h4v6h-2v2h-2v2z" />
            <path fill="#f2ab78" d="M18 19h-2v-2h-2v-2h-2v-4h2v2h2v2h2zM34 18v-4h3v-2h2v4h-2v2z" />
          </g>
        </g>
        <path fill="#41261e" d="M17 20h2v-3h4v-2h9v2h3v3h2v6h3v4h-2v2h-3v1h-9v-1h-4v-2h-3v-3h-2Z" />
        <path fill="#cd7c44" d="M18 21h2v-3h4v-2h7v2h3v3h2v6h3v2h-2v2h-3v1h-8v-1h-3v-2h-3v-3h-2z" />
        <path fill="#e9a663" d="M20 21h2v-2h3v-2h6v2h2v3h2v4h-5v2h-8v-2h-2z" />
        <path fill="#fff1cd" d="M23 28h3v-3h3v-4h3v-2h1v3h2v5h4v2h-2v2h-3v1h-7v-1h-3v-1h-1Z" />
        <path fill="#f4c491" d="M24 26h3v1h-3z" />
        <path fill="#fff1cd" d="M22 21h2v1h-2z" />
        <path fill="#fff1cd" d="M24 19h2v1h-2z" />
        <g transform="translate(28 21)"><Eye state={state} /></g>
        <path fill="#41261e" d="M36 26h4v2h-4z" />
        <path fill="#91542e" d="M37 26h1v1h-1z" />
        {state === 'pending' && <Letter x={33} y={28} />}
      </g>
      <g className="pet-ribbon">
        <g className="pose-1">
          <path fill="#d6583e" d="M21 32h4v2h-2v4h-3v-4h1z" />
        </g>
        <g className="pose-2">
          <path fill="#d6583e" d="M21 32h4v1h-3v3h-3v1h-2v-3h3z" />
        </g>
      </g>
      <path fill="#0c4040" d="M19 28h3v2h3v1h5v1h3v3h-7v-1h-4v-1h-3Z" />
      <path fill="#145c5d" d="M20 29h2v2h3v1h5v1h2v1h-6v-1h-4v-1h-2z" />
      <path fill="#66c5b6" d="M23 31h3v1h-3z" />
      <path fill="#9f571b" d="M27 34h4v3h-4z" />
      <path fill="#ffcf73" d="M28 34h2v2h-2z" />
    </g>
  </>;
}

function Whale({ state }: Pick<ArtProps, 'state'>) {
  return <>
    <g className="pet-tail">
      <g className="pose-1">
        <path fill="#163849" d="M18 38h-7v-2H8v-3H6v-4H3v-2H1v-5h5v1h3v-3h5v5h-2v3h2v3h5Z" />
        <path fill="#298fa1" d="M17 37h-5v-2H9v-3H7v-4H4v-2H2v-3h3v1h5v-3h3v3h-2v5h2v3h5z" />
        <path fill="#73ccc7" d="M3 24h3v1h-3z" />
        <path fill="#73ccc7" d="M7 28h3v1h-3z" />
      </g>
      <g className="pose-2">
        <path fill="#163849" d="M18 39H9v-2H6v-3H4v-2H1v-5h4v-2h2v-2h5v5h-2v3h7z" />
        <path fill="#298fa1" d="M17 38h-7v-2H7v-3H5v-2H2v-3h4v-2h2v-2h3v3H9v5h8Z" />
        <path fill="#73ccc7" d="M5 29h4v1h-4z" />
      </g>
      <g className="pose-3">
        <path fill="#163849" d="M18 37h-4v-3h-3v-3H9v-6H7v-3H5v-7h4v2h3v2h2v-2h5v4h-2v3h-3v3h2v2h3Z" />
        <path fill="#298fa1" d="M17 36h-2v-3h-3v-3h-2v-6H8v-3H6v-5h2v2h3v2h4v-2h3v2h-2v3h-3v5h2v2h3Z" />
        <path fill="#73ccc7" d="M8 19h2v2h-2z" />
        <path fill="#73ccc7" d="M10 24h2v1h-2z" />
      </g>
    </g>
    <path fill="#163849" d="M12 33h2v-7h2v-4h3v-3h4v-2h10v1h4v2h3v3h2v4h2v8h-2v3h-4v2h-4v2H21v-1h-5v-2h-4Z" />
    <path fill="#298fa1" d="M12 33h3v-6h2v-4h3v-3h4v-2h8v1h4v2h3v3h2v4h2v6h-2v3h-4v2h-4v2H22v-1h-5v-2h-4Z" />
    <path fill="#4cb4ba" d="M15 30h1v-4h2v-3h3v-2h3v-2h8v1h4v2h2v3h-6v2h-7v2h-7v2h-3Z" />
    <path fill="#73ccc7" d="M19 25v-2h2v-2h3v-2h7v1h-6v2h-3v2h-2v1z" />
    <path fill="#d7f2e6" d="M23 22h3v1h-3z" />
    <path fill="#d7f2e6" d="M21 24h1v1h-1z" />
    <path fill="#d7f2e6" d="M15 35h4v1h6v-1h7v-1h5v-2h6v2h-2v3h-4v2h-4v2H22v-1h-5v-2h-2Z" />
    <path fill="#fff6df" d="M24 37h6v-1h6v-2h5v2h-4v2h-5v2h-8z" />
    <path fill="#fde3a4" d="M26 24h1v2h2v1h-2v2h-1v-2h-2v-1h2Z" />
    <path fill="#ffb889" d="M31 31h4v1h-4z" />
    <g transform="translate(34 26)" color="#163849"><Eye state={state} /></g>
    <path fill="#163849" d="M40 31h3v1h-3z" />
    <g className="pet-fin">
      <g className="pose-1">
        <path fill="#163849" d="M21 32h6v4h-2v2h-2v2h-6v-4h2v-2h2Z" />
        <path fill="#1f7587" d="M21 33h5v2h-2v2h-2v2h-4v-2h2v-2h1z" />
      </g>
      <g className="pose-2">
        <path fill="#163849" d="M21 32h5v3h-3v2h-8v-3h3v-1h3z" />
        <path fill="#226f80" d="M17 34h6v2h-6z" />
      </g>
      <g className="pose-3">
        <path fill="#163849" d="M23 32h5v6h-1v3h-2v2h-4v-5h1v-4h1z" />
        <path fill="#1f7587" d="M23 34h3v6h-3z" />
        <path fill="#73ccc7" d="M22 40h2v2h-2z" />
      </g>
    </g>
    <g className="pet-spray">
      <g className="splash-1">
        <path fill="#298fa1" d="M26 17v-3h-2v-1h3v2h1v-3h2v2h-1v3z" />
      </g>
      <g className="splash-2">
        <path fill="#298fa1" d="M26 17v-4h-2v-2h-3V9h4v2h2v3h1v-3h2V9h3v2h-2v2h-2v4Z" />
        <path fill="#73ccc7" d="M19 11h2v2h-2z" />
        <path fill="#298fa1" d="M33 8h2v2h-2z" />
      </g>
      <g className="splash-3">
        <path fill="#298fa1" d="M26 17v-4h-1v-3h-2V8h-3V6h4v2h2v2h1v3h1V9h1V7h2V5h4v3h-3v2h-2v3h-1v4Z" />
        <path fill="#73ccc7" d="M18 8h2v3h-2z" />
        <path fill="#298fa1" d="M34 11h2v2h-2z" />
        <path fill="#73ccc7" d="M26 4h1v2h-1z" />
      </g>
      <g className="splash-4">
        <path fill="#298fa1" d="M20 12h2v2h-2z" />
        <path fill="#298fa1" d="M32 9h2v3h-2z" />
        <path fill="#73ccc7" d="M26 15h2v2h-2z" />
        <path fill="#298fa1" d="M17 14h1v1h-1z" />
      </g>
    </g>
    <g className="pet-bubbles">
      <g className="bubble-1">
        <path fill="#399caf" d="M45 29h2v2h-2z" />
      </g>
      <g className="bubble-2">
        <path fill="#399caf" d="M47 25h2v1h-2z" />
        <path fill="#399caf" d="M47 28h2v1h-2z" />
        <path fill="#399caf" d="M46 26h1v2h-1z" />
        <path fill="#399caf" d="M49 26h1v2h-1z" />
        <path fill="#efffff" d="M47 26h2v2h-2z" />
      </g>
      <g className="bubble-3">
        <path fill="#399caf" d="M47 22h2v1h-2z" />
        <path fill="#399caf" d="M47 25h2v1h-2z" />
        <path fill="#399caf" d="M46 23h1v2h-1z" />
        <path fill="#399caf" d="M49 23h1v2h-1z" />
        <path fill="#efffff" d="M47 23h2v2h-2z" />
        <path fill="#399caf" d="M44 27h2v2h-2z" />
      </g>
      <g className="bubble-4">
        <path fill="#399caf" d="M45 19h2v1h-2z" />
        <path fill="#399caf" d="M45 22h2v1h-2z" />
        <path fill="#399caf" d="M44 20h1v2h-1z" />
        <path fill="#399caf" d="M47 20h1v2h-1z" />
        <path fill="#efffff" d="M45 20h2v2h-2z" />
        <path fill="#399caf" d="M46 24h2v2h-2z" />
      </g>
      <g className="bubble-5">
        <path fill="#399caf" d="M48 21h2v2h-2z" />
      </g>
    </g>
    {state === 'pending' && <Letter x={38} y={31} />}
  </>;
}

export const CompanionArt = memo(function CompanionArt({ animal, state }: ArtProps) {
  const Animal = { bird: Bird, deer: Deer, whale: Whale }[animal];
  return (
    <g className="pet-body" color="#41261e">
      <Animal state={state} />
      {state === 'done' && <path className="pet-sparkle" fill="#d48519" d="M8 7h2v3h3v2h-3v3H8v-3H5v-2h3ZM44 10h1v2h2v1h-2v2h-1v-2h-2v-1h2Z" />}
    </g>
  );
});

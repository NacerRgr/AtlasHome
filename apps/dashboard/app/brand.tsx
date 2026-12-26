import Image from 'next/image';

export function Brand() {
  return <div className="brand"><Image src="/icon.svg" width={38} height={38} alt="" />Atlas Home</div>;
}

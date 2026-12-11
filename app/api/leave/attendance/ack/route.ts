import { NextResponse } from 'next/server';

export async function POST() {
  return NextResponse.json({ error: 'Open the attendance issue and choose Mark LWP with a reason.' }, { status: 410 });
}

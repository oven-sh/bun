import asyncio, dataclasses, datetime, enum, os, subprocess, sys, threading, time, js
import helper

count = 0
def bump():
    global count
    count += 1
    return count
def add(a, b): return a + b
def calls_add(): return add(1, 2)
def calls_helper(): return helper.double(2)
def call(function): return function(1, k=2)
def evaluate(text, **names): return eval(text, globals() | names)
def fail(): raise ValueError('boom')
async def fail_later(): raise ValueError('boom')
async def later(): return await asyncio.sleep(0.001, await asyncio.to_thread(add, 1, 2))

class Color(enum.Enum): RED = 1
class Failure(Exception): pass
class Box[T]: pass

@dataclasses.dataclass
class Data:
    a: int
    b: list

class Base:
    LIMIT = 3
    def __init__(self, x=1): self.x = x
    def m(self): return self.x
    def n(self): return self.m() + 1
    async def co(self): return 1
    def __len__(self): return self.x
    def __enter__(self): return self
    def __exit__(self, *error): pass
    @staticmethod
    def s(): return 's'
    @classmethod
    def c(cls): return cls.__name__
    @property
    def p(self): return self.x

class Derived(Base): pass
instance = Base(5)

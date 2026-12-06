"""The macOS recorder buffer and the LLM warm-up (5 Dec, the agent on jr's Mac, issue #121)."""
import sys
import unittest
from unittest import mock

from voice import audio, llm


class BufferFrames(unittest.TestCase):
    def test_macos_keeps_the_default_buffer(self):
        # CoreAudio refused blocksize=1600 on BlackHole 2ch (15-512 frames): the first turn of a call stopped
        with mock.patch.object(sys, "platform", "darwin"):
            self.assertIsNone(audio.buffer_frames(audio.BLOCK))

    def test_windows_and_linux_keep_the_block(self):
        for platform in ("win32", "linux"):
            with mock.patch.object(sys, "platform", platform):
                self.assertEqual(audio.buffer_frames(audio.BLOCK), audio.BLOCK)


class WarmUp(unittest.TestCase):
    def test_warm_up_loads_the_model_with_the_chat_options(self):
        # a warm-up without options loads the server's default context; chat() then asks num_ctx 4096 and Ollama
        # reloads the model during the caller's first turn (9.2 s on the DACHS GPU)
        o = llm.Ollama(model="qwen3-vl:2b-instruct", num_ctx=4096)
        tags = mock.MagicMock()
        tags.__enter__.return_value.read.return_value = b'{"models": [{"name": "qwen3-vl:2b-instruct"}]}'
        posts = []

        def post(path, body, timeout):
            posts.append((path, body))
            return {"message": {"content": "{}"}}

        with mock.patch.object(o.opener, "open", return_value=tags), mock.patch.object(o, "_post", side_effect=post):
            o.check(warm=True)
            o.chat([{"role": "user", "content": "x"}])
        (warm_path, warm), (chat_path, chat) = posts
        self.assertEqual((warm_path, chat_path), ("/api/generate", "/api/chat"))
        self.assertEqual(warm["options"], chat["options"])
        self.assertEqual(warm["keep_alive"], chat["keep_alive"])


if __name__ == "__main__":
    unittest.main()

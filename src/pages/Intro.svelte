<script>
  import { Heading } from "flowbite-svelte"
  import { getIntroSound } from "../lib/AppStore"

  export let timer = 2000
  export let introDelay = 500
  export let onfinish = () => {}
  export let visible = true

  let logoPath = "logo-256.png"
  let audioSrc = "intro.mp3"
  let audioVol = 0.25

  let started = false

  // Fades the logo in and counts down to the main screen. Runs once, with or without sound.
  let start = (container) => {
    if (started) return
    started = true
    container.style.opacity = 1
    setTimeout(onfinish, timer)
  }

  let onContainerLoad = (event) => {
    let eAudio = event.target
    let container = eAudio.parentElement
    setTimeout(async ()=>{
      // Turned off in Settings: show the intro without sound.
      let playSound = await getIntroSound().catch(() => true)
      if (!playSound) return start(container)
      eAudio.volume = audioVol
      eAudio.addEventListener("play", () => start(container))
      // If the webview blocks autoplay, show the intro silently instead of hanging on a blank screen.
      eAudio.play().catch((e) => {
        console.warn("Couldn't play the intro sound", e)
        start(container)
      })
    }, introDelay)

}

  let onAudioError = (event) => {
    console.warn("Couldn't load the intro sound")
    setTimeout(() => start(event.target.parentElement), introDelay)
  }

</script>

{#if visible}
<div class="container">
  <div class="contents">
    <img src={logoPath} alt="" />
    <h1>CCMM</h1>
    <h2>Cortex Command Mod Manager</h2>
  </div>
  <audio on:loadeddata={onContainerLoad} on:error={onAudioError} src={audioSrc}></audio>
</div>
{/if}

<style>
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@100..900&display=swap');

div.container {
font-family: "Inter", sans-serif;
display: flex;
flex-direction:  column;
justify-content: center;
height: 90%;
width: 100%;
  opacity: 0;
}



img {
  width: 8rem;
  margin-bottom: 2rem;
}

div.contents {
  align-items: center;
  display: flex;
  /* heightg  */
  flex-direction: column;
}

h1, h2 {
  font-weight: 200;
  display: inline-block;
}
h1 { 

  font-size: 3rem;
  line-height: 3rem;
  margin-bottom: 1rem;
}
h2 {
  font-size: 2rem;
  line-height: 2rem;
}

</style>
